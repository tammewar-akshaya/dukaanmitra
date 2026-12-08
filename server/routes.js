import express from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { loginUser, registerUser, requireAuth } from './auth.js';
import { getSupabase } from './db.js';
import {
  ALLOWED_MIME_TYPES,
  ExtractedSchema,
  MAX_FILE_BYTES,
  extractInput,
} from './extract.js';
import { resumeAgentRun, startAgentRun } from './agent.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      const err = new Error(`Unsupported file type: ${file.mimetype}`);
      err.status = 400;
      return cb(err);
    }
    return cb(null, true);
  },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI requests. Please wait a moment and try again.' },
});

const CreateRunSchema = z.object({
  goal: z.string().max(500).nullable().optional(),
  inputType: z.enum(['image', 'pdf', 'audio', 'text']).default('text'),
  extracted: ExtractedSchema,
});

const AnswerSchema = z.object({
  answer: z.string().trim().min(1, 'Answer is required').max(1000),
});

const InventorySchema = z.object({
  name: z.string().trim().min(1, 'Item name is required').max(120),
  qty: z.coerce.number().min(0, 'Quantity cannot be negative'),
  unit: z.string().trim().min(1, 'Unit is required').max(30),
  reorder_level: z.coerce.number().min(0, 'Reorder level cannot be negative').default(5),
});

const SupplierSchema = z.object({
  name: z.string().trim().min(1, 'Supplier name is required').max(120),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
});

function buildOrderEmailHtml({ shopName, supplierName, items, message }) {
  const rows = (items || [])
    .map(
      (it) =>
        `<tr><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(it.name)}</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(String(it.qty))} ${escapeHtml(it.unit)}</td></tr>`
    )
    .join('');

  return `
    <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#1f2937;">
      <h2 style="color:#15803d;">Stock Order from ${escapeHtml(shopName || 'Kirana Store')}</h2>
      <p>Namaste ${escapeHtml(supplierName || 'Supplier')},</p>
      <p>${escapeHtml(message)}</p>
      <table style="border-collapse:collapse;width:100%;margin:16px 0;">
        <thead>
          <tr style="background:#f0fdf4;">
            <th style="padding:8px 10px;border:1px solid #ddd;text-align:left;">Item</th>
            <th style="padding:8px 10px;border:1px solid #ddd;text-align:left;">Quantity</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="font-size:12px;color:#6b7280;">Sent via DukaanMitra</p>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function parseFromEmail(fromEmail) {
  const raw = String(fromEmail || '').trim();
  const match = raw.match(/^(?:"?([^"<]+)"?\s*)?<([^>]+)>$/);
  if (match) {
    return { name: (match[1] || 'DukaanMitra').trim(), email: match[2].trim() };
  }
  return { name: 'DukaanMitra', email: raw };
}

export async function sendBrevoEmail({ to, toName, subject, html, text }) {
  const apiKey = process.env.BREVO_API_KEY;
  const fromEmail = process.env.FROM_EMAIL;
  if (!apiKey || !fromEmail) {
    const err = new Error('BREVO_API_KEY and FROM_EMAIL must be configured on the server.');
    err.isConfigError = true;
    throw err;
  }

  const sender = parseFromEmail(fromEmail);

  // Never auto-retry email sends after timeout.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender,
        to: [{ email: to, ...(toName ? { name: toName } : {}) }],
        replyTo: { email: sender.email, name: sender.name },
        subject,
        htmlContent: html,
        textContent: text,
      }),
      signal: controller.signal,
    });

    const body = await response.json().catch(() => ({}));
    console.log('[Brevo] response:', response.status, JSON.stringify(body));
    if (!response.ok) {
      const err = new Error(body?.message || body?.code || `Brevo failed with status ${response.status}`);
      err.isHttpFailure = true;
      throw err;
    }
    return body;
  } catch (err) {
    if (err.name === 'AbortError' || err.code === 'ETIMEDOUT' || err.code === 'UND_ERR_CONNECT_TIMEOUT') {
      const timeoutErr = new Error('Email request timed out. Delivery status is unknown.');
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

// Recompute run status once all pending actions on a run have been resolved.
async function syncRunCompletionAfterAction(supabase, runId, userId) {
  const { data: pending } = await supabase
    .from('actions')
    .select('id')
    .eq('run_id', runId)
    .eq('user_id', userId)
    .eq('status', 'pending');

  if (!pending || pending.length === 0) {
    await supabase
      .from('runs')
      .update({ status: 'completed', updated_at: new Date().toISOString() })
      .eq('id', runId)
      .eq('user_id', userId)
      .eq('status', 'waiting_for_approval');
  }
}

export function createApiRouter({
  extractFn = extractInput,
  startRunFn = startAgentRun,
  resumeRunFn = resumeAgentRun,
  sendEmailFn = sendBrevoEmail,
} = {}) {
  const router = express.Router();

  // --- Auth ---
  router.post('/auth/register', authLimiter, async (req, res, next) => {
    try {
      const result = await registerUser(req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', authLimiter, async (req, res, next) => {
    try {
      const result = await loginUser(req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // --- Extraction (bill image, PDF, voice audio, or typed text) ---
  router.post('/extract', requireAuth, aiLimiter, upload.single('file'), async (req, res, next) => {
    try {
      const result = await extractFn({
        file: req.file || null,
        text: req.body?.text || '',
        goal: req.body?.goal || '',
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Runs ---
  router.post('/runs', requireAuth, aiLimiter, async (req, res, next) => {
    try {
      const parsed = CreateRunSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid run payload' });
      }

      const supabase = getSupabase();
      const { goal, inputType, extracted } = parsed.data;
      const { data: run, error } = await supabase
        .from('runs')
        .insert({
          user_id: req.user.id,
          goal: goal || null,
          input_type: inputType,
          extracted,
          status: 'queued',
        })
        .select('*')
        .single();

      if (error) throw error;

      // Execute the ADK agent asynchronously so the frontend can poll every 1.5s.
      setImmediate(() => {
        startRunFn({ runId: run.id, userId: req.user.id }).catch((err) => {
          console.error('Background run error:', err);
        });
      });

      res.status(201).json({ run });
    } catch (err) {
      next(err);
    }
  });

  router.get('/runs', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const { data: runs, error } = await supabase
        .from('runs')
        .select('id, goal, input_type, status, result, pending_question, created_at, updated_at')
        .eq('user_id', req.user.id)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) throw error;
      res.json({ runs: runs || [] });
    } catch (err) {
      next(err);
    }
  });

  router.get('/runs/:id', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const runId = req.params.id;

      const { data: run, error: runErr } = await supabase
        .from('runs')
        .select('*')
        .eq('id', runId)
        .eq('user_id', req.user.id)
        .maybeSingle();

      if (runErr) throw runErr;
      if (!run) {
        return res.status(404).json({ error: 'Run not found' });
      }

      const [{ data: steps, error: stepsErr }, { data: actions, error: actErr }] = await Promise.all([
        supabase
          .from('steps')
          .select('*')
          .eq('run_id', runId)
          .order('created_at', { ascending: true }),
        supabase
          .from('actions')
          .select('*')
          .eq('run_id', runId)
          .eq('user_id', req.user.id)
          .order('created_at', { ascending: true }),
      ]);

      if (stepsErr) throw stepsErr;
      if (actErr) throw actErr;

      res.json({
        run,
        steps: steps || [],
        actions: actions || [],
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/runs/:id/answer', requireAuth, aiLimiter, async (req, res, next) => {
    try {
      const parsed = AnswerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Answer is required' });
      }

      const supabase = getSupabase();
      const runId = req.params.id;

      const { data: run, error } = await supabase
        .from('runs')
        .select('id, status')
        .eq('id', runId)
        .eq('user_id', req.user.id)
        .maybeSingle();

      if (error) throw error;
      if (!run) return res.status(404).json({ error: 'Run not found' });
      if (run.status !== 'waiting_for_user') {
        return res.status(409).json({ error: 'This run is not waiting for an answer.' });
      }

      setImmediate(() => {
        resumeRunFn({ runId, userId: req.user.id, answer: parsed.data.answer }).catch((err) => {
          console.error('Background resume error:', err);
        });
      });

      res.status(202).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // --- Action Approval (only endpoint that executes stock updates or sends emails) ---
  router.post('/actions/:id/approve', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const actionId = req.params.id;
      const userId = req.user.id;

      // Atomic conditional update: pending -> processing so double-click cannot execute twice.
      const { data: claimed, error: claimErr } = await supabase
        .from('actions')
        .update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', actionId)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();

      if (claimErr) throw claimErr;
      if (!claimed) {
        return res.status(409).json({ error: 'Action already processed or not found.' });
      }

      if (claimed.type === 'stock_update' || claimed.type === 'sale') {
        const rpcName = claimed.type === 'sale' ? 'apply_sale' : 'apply_stock_update';
        const { data: rpcResult, error: rpcErr } = await supabase.rpc(rpcName, {
          p_user_id: userId,
          p_items: claimed.payload?.items || [],
        });

        if (rpcErr) {
          const { data: failedAction } = await supabase
            .from('actions')
            .update({
              status: 'failed',
              error_message: rpcErr.message,
              updated_at: new Date().toISOString(),
            })
            .eq('id', actionId)
            .eq('user_id', userId)
            .select('*')
            .single();

          await syncRunCompletionAfterAction(supabase, claimed.run_id, userId);
          return res.status(400).json({ error: rpcErr.message, action: failedAction });
        }

        const { data: approvedAction, error: updErr } = await supabase
          .from('actions')
          .update({
            status: 'approved',
            payload: { ...claimed.payload, applied: rpcResult },
            updated_at: new Date().toISOString(),
          })
          .eq('id', actionId)
          .eq('user_id', userId)
          .select('*')
          .single();

        if (updErr) throw updErr;
        await syncRunCompletionAfterAction(supabase, claimed.run_id, userId);
        return res.json({ action: approvedAction });
      }

      if (claimed.type === 'supplier_order') {
        const { supplierEmail, supplierName, items, message } = claimed.payload || {};
        try {
          const emailRes = await sendEmailFn({
            to: supplierEmail,
            toName: supplierName,
            subject: `Stock Order from ${req.user.name || 'DukaanMitra Shop'}`,
            html: buildOrderEmailHtml({
              shopName: req.user.name,
              supplierName,
              items,
              message,
            }),
            text: `${message}\n\nItems:\n${(items || []).map((i) => `- ${i.name}: ${i.qty} ${i.unit}`).join('\n')}`,
          });

          const { data: sentAction } = await supabase
            .from('actions')
            .update({
              status: 'sent',
              payload: { ...claimed.payload, emailId: emailRes?.messageId || emailRes?.id || null },
              updated_at: new Date().toISOString(),
            })
            .eq('id', actionId)
            .eq('user_id', userId)
            .select('*')
            .single();

          await syncRunCompletionAfterAction(supabase, claimed.run_id, userId);
          return res.json({ action: sentAction });
        } catch (emailErr) {
          // Timeout must NEVER auto-retry; mark as "unknown" and ask user to verify.
          const newStatus = emailErr?.isTimeout ? 'unknown' : 'failed';
          const { data: errAction } = await supabase
            .from('actions')
            .update({
              status: newStatus,
              error_message: emailErr.message,
              updated_at: new Date().toISOString(),
            })
            .eq('id', actionId)
            .eq('user_id', userId)
            .select('*')
            .single();

          await syncRunCompletionAfterAction(supabase, claimed.run_id, userId);
          const httpCode = emailErr?.isTimeout ? 200 : 502;
          return res.status(httpCode).json({
            action: errAction,
            error: emailErr.message,
          });
        }
      }

      return res.status(400).json({ error: `Unknown action type: ${claimed.type}` });
    } catch (err) {
      next(err);
    }
  });

  router.post('/actions/:id/reject', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const actionId = req.params.id;
      const userId = req.user.id;

      const { data: rejected, error } = await supabase
        .from('actions')
        .update({ status: 'rejected', updated_at: new Date().toISOString() })
        .eq('id', actionId)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();

      if (error) throw error;
      if (!rejected) {
        return res.status(409).json({ error: 'Action already processed or not found.' });
      }

      await syncRunCompletionAfterAction(supabase, rejected.run_id, userId);
      res.json({ action: rejected });
    } catch (err) {
      next(err);
    }
  });

  // --- Inventory CRUD ---
  router.get('/inventory', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('inventory')
        .select('*')
        .eq('user_id', req.user.id)
        .order('name', { ascending: true });

      if (error) throw error;
      res.json({ items: data || [] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/inventory', requireAuth, async (req, res, next) => {
    try {
      const parsed = InventorySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inventory item' });
      }

      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('inventory')
        .insert({ ...parsed.data, user_id: req.user.id })
        .select('*')
        .single();

      if (error) throw error;
      res.status(201).json({ item: data });
    } catch (err) {
      next(err);
    }
  });

  router.put('/inventory/:id', requireAuth, async (req, res, next) => {
    try {
      const parsed = InventorySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inventory item' });
      }

      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('inventory')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('id', req.params.id)
        .eq('user_id', req.user.id)
        .select('*')
        .maybeSingle();

      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Inventory item not found' });
      res.json({ item: data });
    } catch (err) {
      next(err);
    }
  });

  // --- Suppliers CRUD ---
  router.get('/suppliers', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('suppliers')
        .select('*')
        .eq('user_id', req.user.id)
        .order('name', { ascending: true });

      if (error) throw error;
      res.json({ suppliers: data || [] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/suppliers', requireAuth, async (req, res, next) => {
    try {
      const parsed = SupplierSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid supplier' });
      }

      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('suppliers')
        .insert({ ...parsed.data, user_id: req.user.id })
        .select('*')
        .single();

      if (error) throw error;
      res.status(201).json({ supplier: data });
    } catch (err) {
      next(err);
    }
  });

  router.put('/suppliers/:id', requireAuth, async (req, res, next) => {
    try {
      const parsed = SupplierSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid supplier' });
      }

      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('suppliers')
        .update(parsed.data)
        .eq('id', req.params.id)
        .eq('user_id', req.user.id)
        .select('*')
        .maybeSingle();

      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Supplier not found' });
      res.json({ supplier: data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
