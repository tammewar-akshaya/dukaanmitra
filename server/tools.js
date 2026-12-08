import { FunctionTool } from '@google/adk';
import { z } from 'zod';
import { getSupabase } from './db.js';

const MAX_TOOL_CALLS = 12;

async function recordStep(runId, { kind, tool = null, input = null, observation = null, status = 'done' }) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('steps')
    .insert({ run_id: runId, kind, tool, input, observation, status })
    .select('id')
    .single();
  if (error) {
    console.error('Failed to record step:', error.message);
    return null;
  }
  return data?.id || null;
}

async function updateStep(stepId, fields) {
  if (!stepId) return;
  const supabase = getSupabase();
  const { error } = await supabase.from('steps').update(fields).eq('id', stepId);
  if (error) {
    console.error('Failed to update step:', error.message);
  }
}

// Retry helper for read-only DB tools (2 retries with backoff), logging retries into the live trace.
async function withToolRetry(runId, toolName, fn, retries = 2, baseDelayMs = 300) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await recordStep(runId, {
          kind: 'retry',
          tool: toolName,
          input: { attempt: attempt + 1 },
          observation: { error: err?.message || String(err), nextAttempt: attempt + 2 },
          status: 'retrying',
        });
        await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt)));
      }
    }
  }
  throw lastError;
}

// Pure deterministic calculator for bill verification (never delegated to the LLM).
export function calculateBillTotals(items, billTotal) {
  const normalizedItems = (items || []).map((item, idx) => {
    const qty = typeof item.qty === 'number' && Number.isFinite(item.qty) ? item.qty : null;
    const unitPrice = typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice) ? item.unitPrice : null;
    const lineTotal = typeof item.lineTotal === 'number' && Number.isFinite(item.lineTotal) ? item.lineTotal : null;

    const calculatedLine = qty !== null && unitPrice !== null ? Number((qty * unitPrice).toFixed(2)) : null;
    const effectiveLine = lineTotal !== null ? lineTotal : calculatedLine;

    let lineMismatch = null;
    if (lineTotal !== null && calculatedLine !== null && Math.abs(lineTotal - calculatedLine) > 0.5) {
      lineMismatch = Number((lineTotal - calculatedLine).toFixed(2));
    }

    return {
      index: idx,
      name: item.name || `Item ${idx + 1}`,
      qty,
      unitPrice,
      printedLineTotal: lineTotal,
      calculatedLineTotal: calculatedLine,
      effectiveLineTotal: effectiveLine,
      lineMismatch,
    };
  });

  const computedTotal = Number(
    normalizedItems
      .reduce((sum, row) => sum + (row.effectiveLineTotal ?? 0), 0)
      .toFixed(2)
  );

  const printedBillTotal =
    typeof billTotal === 'number' && Number.isFinite(billTotal) ? Number(billTotal.toFixed(2)) : null;
  const difference =
    printedBillTotal !== null ? Number((printedBillTotal - computedTotal).toFixed(2)) : null;
  const matches = printedBillTotal !== null ? Math.abs(difference) <= 0.5 : null;

  return {
    computedTotal,
    printedBillTotal,
    difference,
    matches,
    lineChecks: normalizedItems,
  };
}

function matchByTokens(query, candidates) {
  const q = query.trim().toLowerCase();
  if (!q) return { exactMatch: null, candidates: [] };

  const exact = candidates.find((c) => c.name.trim().toLowerCase() === q) || null;
  if (exact) {
    return { exactMatch: exact, candidates: [exact] };
  }

  const qTokens = q.split(/\s+/).filter((t) => t.length >= 2);
  const scored = candidates
    .map((c) => {
      const nameLower = c.name.trim().toLowerCase();
      let score = 0;
      if (nameLower.includes(q) || q.includes(nameLower)) score += 10;
      for (const tok of qTokens) {
        if (nameLower.includes(tok)) score += 3;
      }
      return { item: c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  // If the top match clearly dominates and is a strong substring match, still return candidates for transparency.
  return {
    exactMatch: null,
    candidates: scored.map((s) => s.item),
  };
}

// Create all 8 ADK tools bound to the server-verified userId and runId.
export function createRunTools({ userId, runId, state }) {
  async function executeWithTrace(toolName, input, fn, { allowBeforePlan = false } = {}) {
    if (!allowBeforePlan && !state.planSaved) {
      const errObs = { error: 'You must call save_plan(steps) first before calling any other tool.' };
      await recordStep(runId, { kind: 'tool', tool: toolName, input, observation: errObs, status: 'failed' });
      return errObs;
    }

    if (state.toolCalls >= MAX_TOOL_CALLS) {
      const errObs = { error: `Maximum tool call limit (${MAX_TOOL_CALLS}) reached for this run.` };
      await recordStep(runId, { kind: 'error', tool: toolName, input, observation: errObs, status: 'failed' });
      return errObs;
    }

    state.toolCalls += 1;
    console.log(`[Tool] ${toolName} run=${runId} call#${state.toolCalls}`, JSON.stringify(input));
    const stepId = await recordStep(runId, {
      kind: toolName === 'save_plan' ? 'plan' : toolName === 'ask_user' ? 'question' : 'tool',
      tool: toolName,
      input,
      status: 'running',
    });

    try {
      const result = await fn();
      console.log(`[Tool] ${toolName} ok:`, JSON.stringify(result));
      await updateStep(stepId, {
        observation: result,
        status: toolName === 'ask_user' ? 'waiting' : 'done',
      });
      return result;
    } catch (err) {
      console.error(`[Tool] ${toolName} error:`, err?.message || err);
      const errObs = { error: err?.message || String(err) };
      await updateStep(stepId, {
        observation: errObs,
        status: 'failed',
      });
      return errObs;
    }
  }

  const savePlanTool = new FunctionTool({
    name: 'save_plan',
    description: 'Stores your numbered execution plan for this run. MUST be called first before any other tool.',
    parameters: z.object({
      steps: z.array(z.string()).min(1).describe('Ordered list of numbered plan steps in plain language.'),
    }),
    execute: async ({ steps }) =>
      executeWithTrace(
        'save_plan',
        { steps },
        async () => {
          state.planSaved = true;
          return { saved: true, stepCount: steps.length, steps };
        },
        { allowBeforePlan: true }
      ),
  });

  const lookupInventoryTool = new FunctionTool({
    name: 'lookup_inventory',
    description: 'Looks up items in the shop inventory by name.',
    parameters: z.object({
      itemNames: z.array(z.string()).min(1).describe('List of item names to search in inventory.'),
    }),
    execute: async ({ itemNames }) =>
      executeWithTrace('lookup_inventory', { itemNames }, async () => {
        return withToolRetry(runId, 'lookup_inventory', async () => {
          const supabase = getSupabase();
          const { data: allItems, error } = await supabase
            .from('inventory')
            .select('id, name, qty, unit, reorder_level')
            .eq('user_id', userId)
            .order('name', { ascending: true });

          if (error) throw error;

          const results = itemNames.map((query) => {
            const match = matchByTokens(query, allItems || []);
            return {
              query,
              exactMatch: match.exactMatch,
              candidates: match.candidates,
              ambiguous: !match.exactMatch && match.candidates.length > 1,
            };
          });

          return { results, totalInventoryCount: (allItems || []).length };
        });
      }),
  });

  const verifyBillTotalTool = new FunctionTool({
    name: 'verify_bill_total',
    description: 'Verifies line totals and bill total in deterministic code. Use this for all bill math instead of calculating in your head.',
    parameters: z.object({
      items: z.array(
        z.object({
          name: z.string().nullable().optional(),
          qty: z.number().nullable().optional(),
          unitPrice: z.number().nullable().optional(),
          lineTotal: z.number().nullable().optional(),
        })
      ).describe('Bill line items to sum and verify.'),
      billTotal: z.number().nullable().describe('The printed bill total from the bill, or null if absent.'),
    }),
    execute: async ({ items, billTotal }) =>
      executeWithTrace('verify_bill_total', { items, billTotal }, async () => {
        return calculateBillTotals(items, billTotal);
      }),
  });

  const findSupplierTool = new FunctionTool({
    name: 'find_supplier',
    description: 'Finds suppliers for this shop by name (or lists all suppliers if name is empty).',
    parameters: z.object({
      name: z.string().describe('Supplier name or partial name to search. Pass empty string to list all suppliers.'),
    }),
    execute: async ({ name }) =>
      executeWithTrace('find_supplier', { name }, async () => {
        return withToolRetry(runId, 'find_supplier', async () => {
          const supabase = getSupabase();
          const { data: suppliers, error } = await supabase
            .from('suppliers')
            .select('id, name, email')
            .eq('user_id', userId)
            .order('name', { ascending: true });

          if (error) throw error;

          if (!name.trim()) {
            return {
              exactMatch: null,
              candidates: suppliers || [],
              ambiguous: (suppliers || []).length > 1,
            };
          }

          const match = matchByTokens(name, suppliers || []);
          return {
            exactMatch: match.exactMatch,
            candidates: match.candidates,
            ambiguous: !match.exactMatch && match.candidates.length > 1,
          };
        });
      }),
  });

  const findLowStockTool = new FunctionTool({
    name: 'find_low_stock',
    description: 'Finds all inventory items whose current quantity is at or below their reorder level.',
    parameters: z.object({}),
    execute: async () =>
      executeWithTrace('find_low_stock', {}, async () => {
        return withToolRetry(runId, 'find_low_stock', async () => {
          const supabase = getSupabase();
          const { data: items, error } = await supabase
            .from('inventory')
            .select('id, name, qty, unit, reorder_level')
            .eq('user_id', userId)
            .order('name', { ascending: true });

          if (error) throw error;

          const lowStock = (items || []).filter(
            (item) => Number(item.qty) <= Number(item.reorder_level)
          );
          return { lowStock, count: lowStock.length };
        });
      }),
  });

  const proposeStockUpdateTool = new FunctionTool({
    name: 'propose_stock_update',
    description: 'Creates a PENDING stock update approval card for the shop owner. Does NOT modify inventory directly.',
    parameters: z.object({
      items: z.array(
        z.object({
          inventoryId: z.string().nullable().optional().describe('Matched inventory UUID if existing item, or null for new item.'),
          name: z.string().min(1).describe('Item name.'),
          // Avoid z.number().positive() because Gemini rejects Zod v4's exclusiveMinimum field.
          qty: z.number().describe('Positive quantity (> 0) to add to stock.'),
          unit: z.string().min(1).describe('Unit such as kg, pcs, L.'),
        })
      ).min(1),
    }),
    execute: async ({ items }) =>
      executeWithTrace('propose_stock_update', { items }, async () => {
        for (const item of items) {
          if (!(item.qty > 0)) {
            throw new Error(`Invalid quantity for "${item.name}": must be > 0`);
          }
        }
        const supabase = getSupabase();
        const { data: action, error } = await supabase
          .from('actions')
          .insert({
            run_id: runId,
            user_id: userId,
            type: 'stock_update',
            payload: { items },
            status: 'pending',
          })
          .select('id, type, status')
          .single();

        if (error) throw error;
        state.pendingActionCreated = true;
        return {
          actionId: action.id,
          type: action.type,
          status: action.status,
          itemCount: items.length,
          note: 'Pending approval created. Stock will only update after the shop owner clicks Approve.',
        };
      }),
  });

  const proposeSupplierOrderTool = new FunctionTool({
    name: 'propose_supplier_order',
    description: 'Creates a PENDING supplier email order approval card for the shop owner. Does NOT send email directly.',
    parameters: z.object({
      supplierId: z.string().min(1).describe('UUID of the supplier from find_supplier.'),
      items: z.array(
        z.object({
          name: z.string().min(1),
          // Avoid z.number().positive() because Gemini rejects Zod v4's exclusiveMinimum field.
          qty: z.number().describe('Positive quantity (> 0) to order.'),
          unit: z.string().min(1),
        })
      ).min(1),
      message: z.string().min(1).describe('Clear, polite order message for the supplier.'),
    }),
    execute: async ({ supplierId, items, message }) =>
      executeWithTrace('propose_supplier_order', { supplierId, items, message }, async () => {
        for (const item of items) {
          if (!(item.qty > 0)) {
            throw new Error(`Invalid quantity for "${item.name}": must be > 0`);
          }
        }
        const supabase = getSupabase();
        const { data: supplier, error: supErr } = await supabase
          .from('suppliers')
          .select('id, name, email')
          .eq('id', supplierId)
          .eq('user_id', userId)
          .maybeSingle();

        if (supErr) throw supErr;
        if (!supplier) {
          throw new Error(`Supplier ${supplierId} not found for your shop.`);
        }

        const { data: action, error } = await supabase
          .from('actions')
          .insert({
            run_id: runId,
            user_id: userId,
            type: 'supplier_order',
            payload: {
              supplierId: supplier.id,
              supplierName: supplier.name,
              supplierEmail: supplier.email,
              items,
              message,
            },
            status: 'pending',
          })
          .select('id, type, status')
          .single();

        if (error) throw error;
        state.pendingActionCreated = true;
        return {
          actionId: action.id,
          type: action.type,
          status: action.status,
          supplierName: supplier.name,
          supplierEmail: supplier.email,
          note: 'Pending supplier order created. Email will only be sent after the shop owner clicks Approve.',
        };
      }),
  });

  const proposeSaleTool = new FunctionTool({
    name: 'propose_sale',
    description: 'Creates a PENDING sale approval card to reduce inventory stock. Does NOT modify inventory directly.',
    parameters: z.object({
      items: z.array(
        z.object({
          inventoryId: z.string().nullable().optional().describe('Matched inventory UUID.'),
          name: z.string().min(1).describe('Item name.'),
          // Avoid z.number().positive() because Gemini rejects Zod v4's exclusiveMinimum field.
          qty: z.number().describe('Positive quantity (> 0) sold.'),
          unit: z.string().min(1).describe('Unit such as kg, pcs, L.'),
        })
      ).min(1),
    }),
    execute: async ({ items }) =>
      executeWithTrace('propose_sale', { items }, async () => {
        for (const item of items) {
          if (!(item.qty > 0)) {
            throw new Error(`Invalid sold quantity for "${item.name}": must be > 0`);
          }
        }
        const supabase = getSupabase();
        const { data: allInv, error: invErr } = await supabase
          .from('inventory')
          .select('id, name, qty, unit')
          .eq('user_id', userId);
        if (invErr) throw invErr;

        // Guard before proposing: never allow unknown items or stock below 0.
        for (const item of items) {
          const match = (allInv || []).find((inv) =>
            item.inventoryId
              ? inv.id === item.inventoryId
              : inv.name.trim().toLowerCase() === item.name.trim().toLowerCase()
          );
          if (!match) {
            throw new Error(`Item "${item.name}" was not found in inventory. Ask the user to clarify.`);
          }
          if (Number(match.qty) < Number(item.qty)) {
            throw new Error(
              `Insufficient stock for "${match.name}": only ${match.qty} ${match.unit} in stock, cannot sell ${item.qty} ${item.unit}. Ask the user.`
            );
          }
        }

        const { data: action, error } = await supabase
          .from('actions')
          .insert({
            run_id: runId,
            user_id: userId,
            type: 'sale',
            payload: { items },
            status: 'pending',
          })
          .select('id, type, status')
          .single();

        if (error) throw error;
        state.pendingActionCreated = true;
        return {
          actionId: action.id,
          type: action.type,
          status: action.status,
          itemCount: items.length,
          note: 'Pending sale created. Stock will only decrease after the shop owner clicks Approve.',
        };
      }),
  });

  const askUserTool = new FunctionTool({
    name: 'ask_user',
    description: 'Pauses the run and asks the shop owner a clarifying question when an item, supplier, quantity, or bill total mismatch is ambiguous.',
    parameters: z.object({
      question: z.string().min(1).describe('Clear, concise question in the user language (Telugu, Hindi, or English).'),
    }),
    execute: async ({ question }, toolContext) =>
      executeWithTrace('ask_user', { question }, async () => {
        const supabase = getSupabase();
        const { error } = await supabase
          .from('runs')
          .update({
            status: 'waiting_for_user',
            pending_question: question,
            updated_at: new Date().toISOString(),
          })
          .eq('id', runId)
          .eq('user_id', userId);

        if (error) throw error;

        state.pausedForUser = true;
        state.pendingQuestion = question;
        if (toolContext) {
          toolContext.actions.skipSummarization = true;
        }
        return { status: 'waiting_for_user', question };
      }),
  });

  return [
    savePlanTool,
    lookupInventoryTool,
    verifyBillTotalTool,
    findSupplierTool,
    findLowStockTool,
    proposeStockUpdateTool,
    proposeSaleTool,
    proposeSupplierOrderTool,
    askUserTool,
  ];
}
