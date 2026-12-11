import { InMemoryRunner, LlmAgent } from '@google/adk';
import assert from 'node:assert/strict';
import test from 'node:test';
import { setSupabaseForTesting } from '../db.js';
import { setExtractRetryDelayForTesting, setGenAIForTesting } from '../extract.js';
import { createApp } from '../index.js';
import { sendBrevoEmail } from '../routes.js';
import { calculateBillTotals, createRunTools } from '../tools.js';

process.env.JWT_SECRET = 'test-jwt-secret-dukaanmitra';
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.BREVO_API_KEY = 'test-brevo-key';
process.env.FROM_EMAIL = 'DukaanMitra <orders@test.local>';

// Minimal in-memory Supabase query builder fake supporting eq/select/insert/update/rpc.
function createFakeSupabase() {
  const tables = {
    users: [],
    inventory: [
      { id: 'inv-1', user_id: 'user-1', name: 'Sona Masoori Rice', qty: 4, unit: 'kg', reorder_level: 15 },
      { id: 'inv-2', user_id: 'user-1', name: 'Basmati Rice', qty: 10, unit: 'kg', reorder_level: 8 },
      { id: 'inv-3', user_id: 'user-1', name: 'Toor Dal', qty: 2, unit: 'kg', reorder_level: 10 },
    ],
    suppliers: [
      { id: 'sup-1', user_id: 'user-1', name: 'Balaji Grains & Oils', email: 'balaji@example.com' },
    ],
    runs: [],
    steps: [],
    actions: [],
  };

  let rpcCalls = 0;

  function makeQuery(tableName) {
    const rows = tables[tableName];
    const filters = [];
    let op = 'select';
    let payload = null;
    let orderCfg = null;
    let limitCount = null;
    let wantSingle = false;
    let wantMaybeSingle = false;

    const builder = {
      select() { return builder; },
      insert(data) {
        op = 'insert';
        payload = Array.isArray(data) ? data : [data];
        return builder;
      },
      update(data) {
        op = 'update';
        payload = data;
        return builder;
      },
      eq(col, val) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      order(col, { ascending = true } = {}) {
        orderCfg = { col, ascending };
        return builder;
      },
      limit(n) {
        limitCount = n;
        return builder;
      },
      single() {
        wantSingle = true;
        return builder;
      },
      maybeSingle() {
        wantMaybeSingle = true;
        return builder;
      },
      then(resolve, reject) {
        try {
          const match = (r) => filters.every((fn) => fn(r));
          let resultData;

          if (op === 'insert') {
            const inserted = payload.map((item, idx) => ({
              id: item.id || `${tableName}-${rows.length + idx + 1}`,
              created_at: new Date().toISOString(),
              ...item,
            }));
            rows.push(...inserted);
            resultData = inserted;
          } else if (op === 'update') {
            const updated = [];
            for (const row of rows) {
              if (match(row)) {
                Object.assign(row, payload);
                updated.push({ ...row });
              }
            }
            resultData = updated;
          } else {
            let selected = rows.filter(match).map((r) => ({ ...r }));
            if (orderCfg) {
              selected.sort((a, b) =>
                orderCfg.ascending
                  ? String(a[orderCfg.col]).localeCompare(String(b[orderCfg.col]))
                  : String(b[orderCfg.col]).localeCompare(String(a[orderCfg.col]))
              );
            }
            if (limitCount !== null) selected = selected.slice(0, limitCount);
            resultData = selected;
          }

          if (wantSingle || wantMaybeSingle) {
            resolve({ data: resultData[0] ?? null, error: null });
          } else {
            resolve({ data: resultData, error: null });
          }
        } catch (err) {
          if (reject) reject(err);
          else resolve({ data: null, error: err });
        }
      },
    };
    return builder;
  }

  return {
    tables,
    getRpcCalls: () => rpcCalls,
    from: (tableName) => makeQuery(tableName),
    async rpc(fnName, args) {
      if (fnName === 'apply_stock_update') {
        rpcCalls += 1;
        const applied = [];
        for (const item of args.p_items) {
          const target = tables.inventory.find(
            (i) => i.user_id === args.p_user_id &&
              (item.inventoryId ? i.id === item.inventoryId : i.name.toLowerCase() === item.name.toLowerCase())
          );
          if (target) {
            const prev = target.qty;
            target.qty += item.qty;
            applied.push({ name: target.name, previousQty: prev, newQty: target.qty, unit: target.unit });
          }
        }
        return { data: applied, error: null };
      }
      if (fnName === 'apply_sale') {
        rpcCalls += 1;
        // Validate all items first so either all succeed or none do.
        const updates = [];
        for (const item of args.p_items) {
          const target = tables.inventory.find(
            (i) => i.user_id === args.p_user_id &&
              (item.inventoryId ? i.id === item.inventoryId : i.name.toLowerCase() === item.name.toLowerCase())
          );
          if (!target) {
            return { data: null, error: { message: `Item "${item.name}" not found in inventory` } };
          }
          if (target.qty - item.qty < 0) {
            return {
              data: null,
              error: { message: `Insufficient stock for "${target.name}": have ${target.qty} ${target.unit}, tried to sell ${item.qty}` },
            };
          }
          updates.push({ target, item });
        }
        const applied = updates.map(({ target, item }) => {
          const prev = target.qty;
          target.qty = prev - item.qty;
          return {
            inventoryId: target.id,
            name: target.name,
            previousQty: prev,
            soldQty: item.qty,
            newQty: target.qty,
            unit: target.unit,
            reorderLevel: target.reorder_level,
            isLow: target.qty <= target.reorder_level,
          };
        });
        return { data: applied, error: null };
      }
      return { data: null, error: { message: 'Unknown RPC' } };
    },
  };
}

async function startTestServer(routeDeps) {
  const app = createApp(routeDeps);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

async function registerAndLogin(baseUrl) {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Raju Kirana',
      email: 'raju@test.local',
      password: 'password123',
    }),
  });
  assert.equal(regRes.status, 201);
  const regData = await regRes.json();
  return regData.token;
}

test('DukaanMitra end-to-end scenarios', async (t) => {
  const fakeDb = createFakeSupabase();
  setSupabaseForTesting(fakeDb);

  let nextGeminiBehavior = null;
  setGenAIForTesting({
    models: {
      async generateContent(req) {
        return nextGeminiBehavior(req);
      },
    },
  });

  let emailMode = 'ok';
  const srv = await startTestServer({
    startRunFn: async () => {},
    resumeRunFn: async () => {},
    sendEmailFn: async () => {
      if (emailMode === 'timeout') {
        const err = new Error('Email request timed out. Delivery status is unknown.');
        err.isTimeout = true;
        throw err;
      }
      return { id: 'email-123' };
    },
  });

  t.after(async () => {
    await srv.close();
  });

  const token = await registerAndLogin(srv.baseUrl);
  const userId = fakeDb.tables.users[0].id;
  // Re-bind seeded items to registered user
  for (const item of fakeDb.tables.inventory) item.user_id = userId;
  for (const sup of fakeDb.tables.suppliers) sup.user_id = userId;

  await t.test('1. Clear bill extraction & deterministic total verification', async () => {
    nextGeminiBehavior = async () => ({
      text: JSON.stringify({
        intent: 'stock_in',
        supplier: 'Balaji Grains & Oils',
        billDate: '2026-12-08',
        transcript: null,
        items: [
          { name: 'Sona Masoori Rice', qty: 10, unit: 'kg', unitPrice: 55, lineTotal: 550, confidence: 'high' },
          { name: 'Toor Dal', qty: 5, unit: 'kg', unitPrice: 140, lineTotal: 700, confidence: 'high' },
        ],
        billTotal: 1250,
        unclear: [],
      }),
    });

    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(1200, 1)], { type: 'image/png' }), 'bill.png');
    form.append('goal', 'Add this supplier bill to my stock and check if the total is correct');

    const res = await fetch(`${srv.baseUrl}/api/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.inputType, 'image');
    assert.equal(data.extracted.items.length, 2);

    const calc = calculateBillTotals(data.extracted.items, data.extracted.billTotal);
    assert.equal(calc.computedTotal, 1250);
    assert.equal(calc.matches, true);
    assert.equal(calc.difference, 0);
  });

  await t.test('2. Blurry bill returns 422 UNREADABLE_INPUT', async () => {
    nextGeminiBehavior = async () => ({
      text: JSON.stringify({
        intent: 'other',
        supplier: null,
        billDate: null,
        transcript: null,
        items: [],
        billTotal: null,
        unclear: ['blurry_or_unreadable'],
      }),
    });

    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(1200, 1)], { type: 'image/jpeg' }), 'blurry.jpg');

    const res = await fetch(`${srv.baseUrl}/api/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(res.status, 422);
    const data = await res.json();
    assert.equal(data.code, 'UNREADABLE_INPUT');
  });

  await t.test('3. Wrong total reports exact difference', () => {
    const calc = calculateBillTotals(
      [
        { name: 'Sona Masoori Rice', qty: 10, unitPrice: 55, lineTotal: 550 },
        { name: 'Toor Dal', qty: 5, unitPrice: 140, lineTotal: 700 },
      ],
      1500
    );
    assert.equal(calc.computedTotal, 1250);
    assert.equal(calc.printedBillTotal, 1500);
    assert.equal(calc.matches, false);
    assert.equal(calc.difference, 250);
  });

  await t.test('4. Telugu voice order extraction', async () => {
    nextGeminiBehavior = async () => ({
      text: JSON.stringify({
        intent: 'order_supplier',
        supplier: 'Balaji',
        billDate: null,
        transcript: 'బియ్యం అయిపోయాయి, బాలజీ నుండి 25 కిలోలు ఆర్డర్ చేయండి',
        items: [
          { name: 'Sona Masoori Rice', qty: 25, unit: 'kg', unitPrice: null, lineTotal: null, confidence: 'high' },
        ],
        billTotal: null,
        unclear: [],
      }),
    });

    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(2000, 2)], { type: 'audio/wav' }), 'telugu.wav');

    const res = await fetch(`${srv.baseUrl}/api/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.inputType, 'audio');
    assert.equal(data.extracted.intent, 'order_supplier');
    assert.ok(data.extracted.transcript.includes('బియ్యం'));
  });

  await t.test('5. Ambiguous item detected & ask_user pauses run', async () => {
    const run = {
      id: 'run-ambig',
      user_id: userId,
      goal: 'Order rice',
      input_type: 'text',
      extracted: {},
      status: 'running',
      created_at: new Date().toISOString(),
    };
    fakeDb.tables.runs.push(run);

    const state = { planSaved: false, toolCalls: 0, pausedForUser: false };
    const tools = createRunTools({ userId, runId: run.id, state });
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));

    // Calling lookup before save_plan is blocked
    const earlyRes = await byName.lookup_inventory.runAsync({ args: { itemNames: ['Rice'] } });
    assert.match(earlyRes.error, /save_plan/);

    await byName.save_plan.runAsync({ args: { steps: ['Check inventory', 'Ask if ambiguous'] } });
    const lookupRes = await byName.lookup_inventory.runAsync({ args: { itemNames: ['Rice'] } });
    assert.equal(lookupRes.results[0].ambiguous, true);
    assert.equal(lookupRes.results[0].candidates.length, 2);

    const askRes = await byName.ask_user.runAsync({
      args: { question: 'Which rice do you mean: Sona Masoori Rice or Basmati Rice?' },
    });
    assert.equal(askRes.status, 'waiting_for_user');
    assert.equal(run.status, 'waiting_for_user');
  });

  await t.test('6. Rejected action does not modify stock', async () => {
    const runId = 'run-reject';
    fakeDb.tables.runs.push({ id: runId, user_id: userId, input_type: 'text', extracted: {}, status: 'waiting_for_approval' });
    const actionId = 'act-reject';
    fakeDb.tables.actions.push({
      id: actionId,
      run_id: runId,
      user_id: userId,
      type: 'stock_update',
      payload: { items: [{ inventoryId: 'inv-1', name: 'Sona Masoori Rice', qty: 10, unit: 'kg' }] },
      status: 'pending',
    });

    const beforeRpc = fakeDb.getRpcCalls();
    const res = await fetch(`${srv.baseUrl}/api/actions/${actionId}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.action.status, 'rejected');
    assert.equal(fakeDb.getRpcCalls(), beforeRpc);
  });

  await t.test('7. Double-click approve only executes once', async () => {
    const runId = 'run-dbl';
    fakeDb.tables.runs.push({ id: runId, user_id: userId, input_type: 'text', extracted: {}, status: 'waiting_for_approval' });
    const actionId = 'act-dbl';
    fakeDb.tables.actions.push({
      id: actionId,
      run_id: runId,
      user_id: userId,
      type: 'stock_update',
      payload: { items: [{ inventoryId: 'inv-1', name: 'Sona Masoori Rice', qty: 10, unit: 'kg' }] },
      status: 'pending',
    });

    const beforeQty = fakeDb.tables.inventory.find((i) => i.id === 'inv-1').qty;
    const beforeRpc = fakeDb.getRpcCalls();

    const [resA, resB] = await Promise.all([
      fetch(`${srv.baseUrl}/api/actions/${actionId}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`${srv.baseUrl}/api/actions/${actionId}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(fakeDb.getRpcCalls(), beforeRpc + 1);
    assert.equal(fakeDb.tables.inventory.find((i) => i.id === 'inv-1').qty, beforeQty + 10);
  });

  await t.test('8. AI extraction switches models round-robin across 4 attempts and email timeout marks unknown', async () => {
    setExtractRetryDelayForTesting(10);
    const prevModel = process.env.GEMINI_MODEL;
    process.env.GEMINI_MODEL = 'gemini-3-flash-preview';
    const triedExtractModels = [];
    nextGeminiBehavior = async (req) => {
      triedExtractModels.push(req.model);
      throw new Error('Gemini 503 unavailable');
    };

    try {
      const form = new FormData();
      form.append('text', 'Add 5 kg sugar');

      const aiRes = await fetch(`${srv.baseUrl}/api/extract`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      assert.equal(aiRes.status, 502);
      assert.deepEqual(triedExtractModels, [
        'gemini-3-flash-preview',
        'gemini-2.5-flash',
        'gemini-3.5-flash-lite',
        'gemini-3-pro-preview',
      ]);
      const aiErr = await aiRes.json();
      assert.equal(aiErr.retryLog.length, 4);
    } finally {
      setExtractRetryDelayForTesting(null);
      process.env.GEMINI_MODEL = prevModel;
    }

    // Email timeout marks action "unknown" without retrying
    emailMode = 'timeout';
    const runId = 'run-email-timeout';
    fakeDb.tables.runs.push({ id: runId, user_id: userId, input_type: 'text', extracted: {}, status: 'waiting_for_approval' });
    const actionId = 'act-email-timeout';
    fakeDb.tables.actions.push({
      id: actionId,
      run_id: runId,
      user_id: userId,
      type: 'supplier_order',
      payload: {
        supplierId: 'sup-1',
        supplierName: 'Balaji Grains & Oils',
        supplierEmail: 'balaji@example.com',
        items: [{ name: 'Sona Masoori Rice', qty: 25, unit: 'kg' }],
        message: 'Please send 25 kg rice.',
      },
      status: 'pending',
    });

    const emailRes = await fetch(`${srv.baseUrl}/api/actions/${actionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(emailRes.status, 200);
    const emailData = await emailRes.json();
    assert.equal(emailData.action.status, 'unknown');
  });

  await t.test('9. @google/adk LlmAgent & InMemoryRunner accept all 9 Zod v4 tools', async () => {
    const state = { planSaved: false, toolCalls: 0, pausedForUser: false };
    const tools = createRunTools({ userId, runId: 'run-adk-check', state });
    assert.equal(tools.length, 9);

    // Ensure every tool generates a valid Gemini FunctionDeclaration from Zod v4
    for (const tool of tools) {
      const decl = tool._getDeclaration();
      assert.ok(decl.name);
      assert.ok(decl.description);
    }

    const agent = new LlmAgent({
      name: 'dukaanmitra_agent',
      model: 'gemini-2.5-flash',
      instruction: 'Test instruction',
      tools,
    });
    const runner = new InMemoryRunner({ appName: 'dukaanmitra', agent });
    const session = await runner.sessionService.createSession({ appName: 'dukaanmitra', userId });
    assert.ok(session.id);
  });

  await t.test('10. CORS preflight allows any localhost port in dev and blocks unknown origins', async () => {
    const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5199',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5199');

    const badRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(badRes.headers.get('access-control-allow-origin'), null);
  });

  await t.test('11. Register accepts shopName alias and rejects missing fields clearly', async () => {
    const missingRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'missing@test.local', password: 'password123' }),
    });
    assert.equal(missingRes.status, 400);
    const missingBody = await missingRes.json();
    assert.equal(missingBody.error, 'Name, email, and password are required.');

    const aliasRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: 'Lakshmi Kirana',
        email: 'lakshmi@test.local',
        password: 'password123',
      }),
    });
    assert.equal(aliasRes.status, 201);
    const aliasBody = await aliasRes.json();
    assert.equal(aliasBody.user.name, 'Lakshmi Kirana');
  });

  await t.test('12. ADK error event marks run FAILED instead of COMPLETED', async () => {
    const { startAgentRun } = await import('../agent.js');
    const runId = 'run-adk-err';
    fakeDb.tables.runs.push({
      id: runId,
      user_id: userId,
      goal: 'Test failure handling',
      input_type: 'text',
      extracted: { intent: 'other', items: [] },
      status: 'queued',
      created_at: new Date().toISOString(),
    });

    const prevKey = process.env.GEMINI_API_KEY;
    const prevModel = process.env.GEMINI_MODEL;
    process.env.GEMINI_API_KEY = '';
    process.env.GEMINI_MODEL = 'gemini-2.5-flash';
    try {
      await startAgentRun({ runId, userId });
    } finally {
      process.env.GEMINI_API_KEY = prevKey;
      process.env.GEMINI_MODEL = prevModel;
    }

    const updatedRun = fakeDb.tables.runs.find((r) => r.id === runId);
    assert.equal(updatedRun.status, 'failed');
    assert.match(updatedRun.result, /^Run failed:/);
  });

  await t.test('13. sendBrevoEmail posts to Brevo v3 API with api-key and replyTo = FROM_EMAIL', async () => {
    const originalFetch = globalThis.fetch;
    let capturedUrl = null;
    let capturedInit = null;

    globalThis.fetch = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(JSON.stringify({ messageId: '<brevo-msg-1>' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    try {
      const res = await sendBrevoEmail({
        to: 'balaji@example.com',
        toName: 'Balaji Grains',
        subject: 'Order',
        html: '<p>25 kg Rice</p>',
        text: '25 kg Rice',
      });
      assert.equal(res.messageId, '<brevo-msg-1>');
      assert.equal(capturedUrl, 'https://api.brevo.com/v3/smtp/email');
      assert.equal(capturedInit.headers['api-key'], 'test-brevo-key');
      const body = JSON.parse(capturedInit.body);
      assert.deepEqual(body.replyTo, { email: 'orders@test.local', name: 'DukaanMitra' });
      assert.deepEqual(body.to, [{ email: 'balaji@example.com', name: 'Balaji Grains' }]);

      // Verify Brevo HTTP error message surfaces cleanly
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ message: 'Invalid sender domain' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      await assert.rejects(
        () => sendBrevoEmail({ to: 'balaji@example.com', subject: 'Order', html: '<p>x</p>', text: 'x' }),
        /Invalid sender domain/
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('14. Normal sale reduces stock and flags low stock', async () => {
    nextGeminiBehavior = async () => ({
      text: JSON.stringify({
        intent: 'sale',
        supplier: null,
        billDate: null,
        transcript: 'Sold 2 kg Sona Masoori Rice and 1 kg Toor Dal',
        items: [
          { name: 'Sona Masoori Rice', qty: 2, unit: 'kg', unitPrice: null, lineTotal: null, confidence: 'high' },
          { name: 'Toor Dal', qty: 1, unit: 'kg', unitPrice: null, lineTotal: null, confidence: 'high' },
        ],
        billTotal: null,
        unclear: [],
      }),
    });

    const form = new FormData();
    form.append('text', 'Sold 2 kg Sona Masoori Rice and 1 kg Toor Dal');
    const extRes = await fetch(`${srv.baseUrl}/api/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(extRes.status, 200);
    const extData = await extRes.json();
    assert.equal(extData.extracted.intent, 'sale');

    const runId = 'run-sale-normal';
    fakeDb.tables.runs.push({ id: runId, user_id: userId, input_type: 'text', extracted: extData.extracted, status: 'running' });

    const state = { planSaved: false, toolCalls: 0, pausedForUser: false };
    const tools = createRunTools({ userId, runId, state });
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
    await byName.save_plan.runAsync({ args: { steps: ['Check stock', 'Propose sale'] } });

    const riceBefore = fakeDb.tables.inventory.find((i) => i.id === 'inv-1').qty;
    const dalBefore = fakeDb.tables.inventory.find((i) => i.id === 'inv-3').qty;

    const propRes = await byName.propose_sale.runAsync({
      args: {
        items: [
          { inventoryId: 'inv-1', name: 'Sona Masoori Rice', qty: 2, unit: 'kg' },
          { inventoryId: 'inv-3', name: 'Toor Dal', qty: 1, unit: 'kg' },
        ],
      },
    });
    assert.equal(propRes.type, 'sale');
    assert.equal(propRes.status, 'pending');

    const appRes = await fetch(`${srv.baseUrl}/api/actions/${propRes.actionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(appRes.status, 200);
    const appData = await appRes.json();
    assert.equal(appData.action.status, 'approved');
    assert.equal(fakeDb.tables.inventory.find((i) => i.id === 'inv-1').qty, riceBefore - 2);
    assert.equal(fakeDb.tables.inventory.find((i) => i.id === 'inv-3').qty, dalBefore - 1);
    assert.equal(appData.action.payload.applied[0].isLow, true);
  });

  await t.test('15. Sell more than stock is blocked (never below 0) & unknown item asks user', async () => {
    const runId = 'run-sale-guard';
    fakeDb.tables.runs.push({ id: runId, user_id: userId, input_type: 'text', extracted: {}, status: 'running' });

    const state = { planSaved: false, toolCalls: 0, pausedForUser: false };
    const tools = createRunTools({ userId, runId, state });
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
    await byName.save_plan.runAsync({ args: { steps: ['Lookup stock', 'Validate qty'] } });

    const dalQty = fakeDb.tables.inventory.find((i) => i.id === 'inv-3').qty;
    const overSell = await byName.propose_sale.runAsync({
      args: {
        items: [{ inventoryId: 'inv-3', name: 'Toor Dal', qty: dalQty + 50, unit: 'kg' }],
      },
    });
    assert.match(overSell.error, /Insufficient stock/);
    assert.equal(fakeDb.tables.inventory.find((i) => i.id === 'inv-3').qty, dalQty);

    const lookupUnknown = await byName.lookup_inventory.runAsync({ args: { itemNames: ['Kaju Katli'] } });
    assert.equal(lookupUnknown.results[0].candidates.length, 0);

    const unknownSell = await byName.propose_sale.runAsync({
      args: { items: [{ name: 'Kaju Katli', qty: 1, unit: 'kg' }] },
    });
    assert.match(unknownSell.error, /not found in inventory/);

    const askRes = await byName.ask_user.runAsync({
      args: { question: 'Only 1 kg Toor Dal is in stock and Kaju Katli was not found. How should I proceed?' },
    });
    assert.equal(askRes.status, 'waiting_for_user');
  });

  await t.test('16. Double-click approve on a sale only reduces stock once', async () => {
    const runId = 'run-sale-dbl';
    fakeDb.tables.runs.push({ id: runId, user_id: userId, input_type: 'text', extracted: {}, status: 'waiting_for_approval' });
    const actionId = 'act-sale-dbl';
    fakeDb.tables.actions.push({
      id: actionId,
      run_id: runId,
      user_id: userId,
      type: 'sale',
      payload: { items: [{ inventoryId: 'inv-2', name: 'Basmati Rice', qty: 3, unit: 'kg' }] },
      status: 'pending',
    });

    const beforeQty = fakeDb.tables.inventory.find((i) => i.id === 'inv-2').qty;
    const beforeRpc = fakeDb.getRpcCalls();

    const [resA, resB] = await Promise.all([
      fetch(`${srv.baseUrl}/api/actions/${actionId}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`${srv.baseUrl}/api/actions/${actionId}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);

    assert.deepEqual([resA.status, resB.status].sort(), [200, 409]);
    assert.equal(fakeDb.getRpcCalls(), beforeRpc + 1);
    assert.equal(fakeDb.tables.inventory.find((i) => i.id === 'inv-2').qty, beforeQty - 3);
  });

  await t.test('17. Production CLIENT_URL normalization allows Vercel origin on OPTIONS and /health', async () => {
    const prevClientUrl = process.env.CLIENT_URL;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.CLIENT_URL = ' "https://dukaanmitra-nu.vercel.app/" ';

    const prodSrv = await startTestServer({
      startRunFn: async () => {},
      resumeRunFn: async () => {},
      sendEmailFn: async () => ({ messageId: 'ok' }),
    });

    try {
      const healthRes = await fetch(`${prodSrv.baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = await healthRes.json();
      assert.equal(healthJson.ok, true);

      const preflight = await fetch(`${prodSrv.baseUrl}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://dukaanmitra-nu.vercel.app',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type,Authorization',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(
        preflight.headers.get('access-control-allow-origin'),
        'https://dukaanmitra-nu.vercel.app'
      );
    } finally {
      await prodSrv.close();
      process.env.CLIENT_URL = prevClientUrl;
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  await t.test('18. Agent switches to a different model round-robin on each 503/429 retry (4 attempts)', async () => {
    const {
      startAgentRun,
      setRunnerFactoryForTesting,
      setAgentRetryDelayForTesting,
    } = await import('../agent.js');
    const prevModel = process.env.GEMINI_MODEL;
    process.env.GEMINI_MODEL = 'gemini-3-flash-preview';
    setAgentRetryDelayForTesting(10);

    const triedModels = [];
    const makeFakeRunner = (model, behavior) => ({
      sessionService: {
        async createSession() {
          return { id: `sess-${model}` };
        },
      },
      async *runAsync() {
        triedModels.push(model);
        yield* behavior();
      },
    });

    try {
      // Case A: 503 -> 429 -> 503 -> succeeds on 4th model (gemini-3-pro-preview)
      const runOkId = 'run-fallback-ok';
      fakeDb.tables.runs.push({
        id: runOkId,
        user_id: userId,
        goal: 'Fallback test',
        input_type: 'text',
        extracted: { intent: 'other', items: [] },
        status: 'queued',
        created_at: new Date().toISOString(),
      });

      setRunnerFactoryForTesting(({ model }) => ({
        runner: makeFakeRunner(model, function* () {
          if (model === 'gemini-3-pro-preview') {
            yield { author: 'dukaanmitra_agent', content: { parts: [{ text: 'Completed on pro preview!' }] } };
          } else {
            yield { author: 'dukaanmitra_agent', errorCode: model === 'gemini-2.5-flash' ? '429' : '503', errorMessage: `${model} busy` };
          }
        }),
      }));

      await startAgentRun({ runId: runOkId, userId });
      assert.deepEqual(triedModels, [
        'gemini-3-flash-preview',
        'gemini-2.5-flash',
        'gemini-3.5-flash-lite',
        'gemini-3-pro-preview',
      ]);
      const okRun = fakeDb.tables.runs.find((r) => r.id === runOkId);
      assert.equal(okRun.status, 'completed');
      assert.equal(okRun.result, 'Completed on pro preview!');

      // Case B: all 4 models fail 503/429 -> run marked FAILED
      triedModels.length = 0;
      const runFailId = 'run-fallback-fail';
      fakeDb.tables.runs.push({
        id: runFailId,
        user_id: userId,
        goal: 'All models fail',
        input_type: 'text',
        extracted: { intent: 'other', items: [] },
        status: 'queued',
        created_at: new Date().toISOString(),
      });

      setRunnerFactoryForTesting(({ model }) => ({
        runner: makeFakeRunner(model, function* () {
          yield { author: 'dukaanmitra_agent', errorCode: '503', errorMessage: `${model} overloaded` };
        }),
      }));

      await startAgentRun({ runId: runFailId, userId });
      assert.deepEqual(triedModels, [
        'gemini-3-flash-preview',
        'gemini-2.5-flash',
        'gemini-3.5-flash-lite',
        'gemini-3-pro-preview',
      ]);
      const failRun = fakeDb.tables.runs.find((r) => r.id === runFailId);
      assert.equal(failRun.status, 'failed');
      assert.match(failRun.result, /gemini-3-pro-preview overloaded/);
    } finally {
      setRunnerFactoryForTesting(null);
      setAgentRetryDelayForTesting(null);
      process.env.GEMINI_MODEL = prevModel;
    }
  });

  await t.test('19. Gmail OAuth routes & sendGmailForUser send RFC 2822 raw base64url email', async () => {
    const {
      getAuthUrl,
      handleCallback,
      sendGmailForUser,
      setGoogleApisForTesting,
    } = await import('../services/gmailOAuthService.js');

    const prevId = process.env.GOOGLE_CLIENT_ID;
    const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
    const prevUri = process.env.GOOGLE_REDIRECT_URI;
    const prevClientUrl = process.env.CLIENT_URL;
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:5001/api/google/callback';
    process.env.CLIENT_URL = 'https://dukaanmitra-nu.vercel.app';

    let capturedSend = null;
    setGoogleApisForTesting({
      auth: {
        OAuth2: class FakeOAuth2 {
          generateAuthUrl(opts) {
            const params = new URLSearchParams({
              client_id: 'test-client-id',
              redirect_uri: 'http://localhost:5001/api/google/callback',
              access_type: opts.access_type,
              prompt: opts.prompt,
              scope: opts.scope.join(' '),
              state: opts.state,
            });
            return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
          }
          async getToken(code) {
            assert.equal(code, 'auth-code-123');
            return { tokens: { access_token: 'acc-1', refresh_token: 'ref-token-1' } };
          }
          setCredentials(creds) {
            this.creds = creds;
          }
        },
      },
      oauth2() {
        return {
          userinfo: {
            async get() {
              return { data: { email: 'raju.shop@gmail.com' } };
            },
          },
        };
      },
      gmail() {
        return {
          users: {
            messages: {
              async send(req) {
                capturedSend = req;
                return { data: { id: 'gmail-msg-99' } };
              },
            },
          },
        };
      },
    });

    try {
      // 1) GET /api/google/connect returns auth URL with account chooser + clientUrl in state JWT
      const connRes = await fetch(
        `${srv.baseUrl}/api/google/connect?clientUrl=${encodeURIComponent('https://dukaanmitra-nu.vercel.app')}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      assert.equal(connRes.status, 200);
      const { url } = await connRes.json();
      assert.ok(url.includes('accounts.google.com'));
      const parsedUrl = new URL(url);
      assert.equal(parsedUrl.searchParams.get('prompt'), 'select_account consent');
      const stateParam = parsedUrl.searchParams.get('state');
      assert.ok(stateParam);

      // 2) Status before callback is disconnected
      const statusBefore = await (await fetch(`${srv.baseUrl}/api/google/status`, {
        headers: { Authorization: `Bearer ${token}` },
      })).json();
      assert.equal(statusBefore.connected, false);

      // 3) Callback exchanges code, stores google_email + google_refresh_token, redirects
      const cbRes = await fetch(
        `${srv.baseUrl}/api/google/callback?code=auth-code-123&state=${encodeURIComponent(stateParam)}`,
        { redirect: 'manual' }
      );
      assert.equal(cbRes.status, 302);
      assert.equal(
        cbRes.headers.get('location'),
        'https://dukaanmitra-nu.vercel.app/suppliers?gmail=connected'
      );

      const statusAfter = await (await fetch(`${srv.baseUrl}/api/google/status`, {
        headers: { Authorization: `Bearer ${token}` },
      })).json();
      assert.equal(statusAfter.connected, true);
      assert.equal(statusAfter.googleEmail, 'raju.shop@gmail.com');

      // 4) sendGmailForUser builds RFC 2822 raw base64url email
      const sent = await sendGmailForUser(userId, {
        to: 'balaji@example.com',
        subject: 'Order 2 kg Rice',
        body: 'Please send 2 kg Rice.',
      });
      assert.equal(sent.provider, 'gmail');
      assert.equal(sent.from, 'raju.shop@gmail.com');
      assert.equal(sent.messageId, 'gmail-msg-99');
      const decodedRaw = Buffer.from(capturedSend.requestBody.raw, 'base64url').toString('utf8');
      assert.match(decodedRaw, /^From: raju\.shop@gmail\.com\r\nTo: balaji@example\.com\r\nSubject: Order 2 kg Rice/);
      assert.match(decodedRaw, /Please send 2 kg Rice\./);

      // 5) Disconnect clears tokens
      const discRes = await fetch(`${srv.baseUrl}/api/google/disconnect`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(discRes.status, 200);
      const statusCleared = await (await fetch(`${srv.baseUrl}/api/google/status`, {
        headers: { Authorization: `Bearer ${token}` },
      })).json();
      assert.equal(statusCleared.connected, false);
      assert.equal(statusCleared.googleEmail, null);

      // Ensure getAuthUrl/handleCallback remain directly callable too
      assert.ok(getAuthUrl(userId).includes('state='));
      const cbDirect = await handleCallback('auth-code-123', stateParam);
      assert.equal(cbDirect.googleEmail, 'raju.shop@gmail.com');
    } finally {
      setGoogleApisForTesting(null);
      process.env.GOOGLE_CLIENT_ID = prevId;
      process.env.GOOGLE_CLIENT_SECRET = prevSecret;
      process.env.GOOGLE_REDIRECT_URI = prevUri;
      process.env.CLIENT_URL = prevClientUrl;
    }
  });

  await t.test('20. propose_supplier_order matches supplier by name/default, sends via Gmail, and handles missing supplier', async () => {
    const { setToolsSendEmailForTesting } = await import('../tools.js');
    const runId = 'run-sup-gmail';
    fakeDb.tables.runs.push({ id: runId, user_id: userId, input_type: 'text', extracted: {}, status: 'running' });

    const sentPayloads = [];
    setToolsSendEmailForTesting(async (_uid, mail) => {
      sentPayloads.push(mail);
      return { provider: 'gmail', from: 'raju.shop@gmail.com', messageId: 'gmail-order-1' };
    });

    try {
      const state = { planSaved: false, toolCalls: 0, pausedForUser: false };
      const tools = createRunTools({ userId, runId, state });
      const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
      await byName.save_plan.runAsync({ args: { steps: ['Lookup supplier', 'Send reorder email'] } });

      // 1) Partial name match ("Balaji") -> sends email and returns SENT observation
      const resNamed = await byName.propose_supplier_order.runAsync({
        args: {
          supplierName: 'Balaji',
          items: [{ name: 'Rice', qty: 2, unit: 'kg' }],
        },
      });
      assert.equal(resNamed.status, 'SENT');
      assert.equal(resNamed.supplierName, 'Balaji Grains & Oils');
      assert.equal(resNamed.supplierEmail, 'balaji@example.com');
      assert.equal(resNamed.from, 'raju.shop@gmail.com');
      assert.equal(resNamed.messageId, 'gmail-order-1');
      assert.match(sentPayloads[0].body, /2 kg Rice/);

      // 2) No supplier name spoken -> falls back to default supplier
      const resDefault = await byName.propose_supplier_order.runAsync({
        args: {
          items: [{ name: 'Toor Dal', qty: 5, unit: 'kg' }],
        },
      });
      assert.equal(resDefault.status, 'SENT');
      assert.equal(resDefault.supplierEmail, 'balaji@example.com');

      // 3) Unknown supplier name -> clear SUPPLIER_NOT_FOUND prompt
      const resMissing = await byName.propose_supplier_order.runAsync({
        args: {
          supplierName: 'Nonexistent Wholesaler',
          items: [{ name: 'Rice', qty: 2, unit: 'kg' }],
        },
      });
      assert.equal(resMissing.status, 'SUPPLIER_NOT_FOUND');
      assert.match(resMissing.message, /Suppliers page/i);
    } finally {
      setToolsSendEmailForTesting(null);
    }
  });
});
