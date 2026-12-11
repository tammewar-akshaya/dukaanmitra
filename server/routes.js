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
import { buildOrderEmailHtml, sendBrevoEmail } from './services/emailService.js';
import { sendGmailForUser } from './services/gmailOAuthService.js';

export { sendBrevoEmail };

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
  sendEmailFn = null,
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
          const textBody = `${message}\n\nItems:\n${(items || []).map((i) => `- ${i.name}: ${i.qty} ${i.unit}`).join('\n')}`;
          const htmlBody = buildOrderEmailHtml({
            shopName: req.user.name,
            supplierName,
            items,
            message,
          });
          const subject = `Stock Order from ${req.user.name || 'DukaanMitra Shop'}`;

          const emailRes = sendEmailFn
            ? await sendEmailFn({
                to: supplierEmail,
                toName: supplierName,
                subject,
                html: htmlBody,
                text: textBody,
              })
            : await sendGmailForUser(userId, {
                to: supplierEmail,
                toName: supplierName,
                subject,
                body: textBody,
                html: htmlBody,
              });

          const { data: sentAction } = await supabase
            .from('actions')
            .update({
              status: 'sent',
              payload: {
                ...claimed.payload,
                from: emailRes?.from || claimed.payload?.from || null,
                emailId: emailRes?.messageId || emailRes?.id || null,
              },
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
