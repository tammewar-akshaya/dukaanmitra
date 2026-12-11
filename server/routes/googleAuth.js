import express from 'express';
import { requireAuth } from '../auth.js';
import { getSupabase } from '../db.js';
import {
  getAuthUrl,
  getPrimaryClientUrl,
  handleCallback,
} from '../services/gmailOAuthService.js';

export function createGoogleAuthRouter({
  getAuthUrlFn = getAuthUrl,
  handleCallbackFn = handleCallback,
} = {}) {
  const router = express.Router();

  // Returns Google OAuth consent URL for the logged-in shopkeeper.
  router.get('/connect', requireAuth, (req, res, next) => {
    try {
      const clientOrigin = req.query?.clientUrl || req.headers.origin || null;
      const url = getAuthUrlFn(req.user.id, clientOrigin);
      res.json({ url });
    } catch (err) {
      next(err);
    }
  });

  // Returns whether the shopkeeper has a connected Gmail account.
  router.get('/status', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const { data: user, error } = await supabase
        .from('users')
        .select('google_email, google_refresh_token')
        .eq('id', req.user.id)
        .maybeSingle();

      if (error) throw error;
      res.json({
        connected: Boolean(user?.google_refresh_token),
        googleEmail: user?.google_email || null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Public Google OAuth callback; exchanges code, saves tokens, redirects to Suppliers page.
  router.get('/callback', async (req, res) => {
    const primaryUrl = getPrimaryClientUrl();
    if (req.query?.error) {
      const reason = encodeURIComponent(String(req.query.error));
      return res.redirect(`${primaryUrl}/suppliers?gmail=error&reason=${reason}`);
    }

    try {
      const { redirectUrl } = await handleCallbackFn(req.query?.code, req.query?.state);
      return res.redirect(redirectUrl);
    } catch (err) {
      console.error('[Gmail OAuth] callback error:', err?.message || err);
      const reason = encodeURIComponent(err?.message || 'OAuth failed');
      return res.redirect(`${primaryUrl}/suppliers?gmail=error&reason=${reason}`);
    }
  });

  // Disconnects the shopkeeper's Gmail account by clearing stored Google tokens.
  router.post('/disconnect', requireAuth, async (req, res, next) => {
    try {
      const supabase = getSupabase();
      const { error } = await supabase
        .from('users')
        .update({ google_email: null, google_refresh_token: null })
        .eq('id', req.user.id);

      if (error) throw error;
      res.json({ ok: true, connected: false, googleEmail: null });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
