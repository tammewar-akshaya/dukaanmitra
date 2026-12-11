import { google } from 'googleapis';
import jwt from 'jsonwebtoken';
import { getSupabase } from '../db.js';
import { sendBrevoEmail } from './emailService.js';

const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
];

let googleOverrideForTesting = null;
export function setGoogleApisForTesting(mockGoogle) {
  googleOverrideForTesting = mockGoogle;
}

function getGoogle() {
  return googleOverrideForTesting || google;
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET must be set in server/.env');
  }
  return secret;
}

export function getPrimaryClientUrl() {
  const entries = (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, ''))
    .filter(Boolean);

  const concrete = entries.find((o) => !o.includes('*'));
  return concrete || 'http://localhost:5173';
}

// Keep callback redirects strictly on an allowed frontend origin (never an open redirect).
function resolveAllowedClientUrl(candidate) {
  if (!candidate) return getPrimaryClientUrl();
  const normalized = String(candidate).trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+$/.test(normalized)) return getPrimaryClientUrl();

  const entries = (process.env.CLIENT_URL || 'http://localhost:*')
    .split(',')
    .map((o) => o.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, ''))
    .filter(Boolean);

  const allowAnyLocalhost =
    process.env.NODE_ENV !== 'production' ||
    entries.includes('http://localhost:*');

  if (entries.includes(normalized)) return normalized;
  if (allowAnyLocalhost && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)) {
    return normalized;
  }
  return getPrimaryClientUrl();
}

function createOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI must be configured on the server.'
    );
  }
  if (process.env.NODE_ENV === 'production' && /localhost|127\.0\.0\.1/i.test(redirectUri)) {
    console.warn(`[Gmail OAuth] WARNING: GOOGLE_REDIRECT_URI points to localhost in production: ${redirectUri}`);
  }

  const g = getGoogle();
  return new g.auth.OAuth2(clientId, clientSecret, redirectUri);
}

// Generate Google OAuth consent URL with account chooser enabled and signed state JWT.
export function getAuthUrl(userId, clientOrigin = null) {
  const oauth2Client = createOAuthClient();
  const clientUrl = resolveAllowedClientUrl(clientOrigin);
  const state = jwt.sign(
    { sub: userId, purpose: 'gmail_oauth', clientUrl },
    getJwtSecret(),
    { expiresIn: '15m' }
  );

  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'select_account consent',
    scope: GMAIL_SCOPES,
    state,
  });
}

// Exchange OAuth code for tokens, save user's google_email + google_refresh_token, return redirect URL.
export async function handleCallback(code, state) {
  if (!code || !state) {
    const err = new Error('Missing OAuth code or state parameter.');
    err.status = 400;
    throw err;
  }

  let payload;
  try {
    payload = jwt.verify(String(state), getJwtSecret());
  } catch {
    const err = new Error('Invalid or expired OAuth state. Please try connecting Gmail again.');
    err.status = 400;
    throw err;
  }

  if (payload?.purpose !== 'gmail_oauth' || !payload?.sub) {
    const err = new Error('Invalid OAuth state payload.');
    err.status = 400;
    throw err;
  }

  const userId = payload.sub;
  const oauth2Client = createOAuthClient();
  const { tokens } = await oauth2Client.getToken(String(code));
  oauth2Client.setCredentials(tokens);

  const g = getGoogle();
  const oauth2 = g.oauth2({ version: 'v2', auth: oauth2Client });
  const userInfoRes = await oauth2.userinfo.get();
  const googleEmail = userInfoRes?.data?.email || null;

  const supabase = getSupabase();
  const { data: existingUser, error: fetchErr } = await supabase
    .from('users')
    .select('id, google_refresh_token')
    .eq('id', userId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existingUser) {
    const err = new Error('User account not found.');
    err.status = 404;
    throw err;
  }

  const refreshToken = tokens?.refresh_token || existingUser.google_refresh_token || null;
  if (!refreshToken) {
    const err = new Error(
      'Google did not return a refresh token. Please remove app access in your Google Account and reconnect.'
    );
    err.status = 400;
    throw err;
  }

  const { error: updateErr } = await supabase
    .from('users')
    .update({
      google_email: googleEmail,
      google_refresh_token: refreshToken,
    })
    .eq('id', userId);

  if (updateErr) throw updateErr;

  const targetClientUrl = resolveAllowedClientUrl(payload.clientUrl);

  return {
    userId,
    googleEmail,
    redirectUrl: `${targetClientUrl}/suppliers?gmail=connected`,
  };
}

function encodeSubjectHeader(subject) {
  const raw = String(subject || '');
  return /^[\x20-\x7E]*$/.test(raw)
    ? raw
    : `=?UTF-8?B?${Buffer.from(raw, 'utf8').toString('base64')}?=`;
}

function buildRawMimeMessage({ from, to, subject, body }) {
  const cleanFrom = String(from || '').replace(/[\r\n]+/g, ' ').trim();
  const cleanTo = String(to || '').replace(/[\r\n]+/g, ' ').trim();
  const lines = [
    ...(cleanFrom ? [`From: ${cleanFrom}`] : []),
    `To: ${cleanTo}`,
    `Subject: ${encodeSubjectHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    String(body || ''),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

// Send an email from the shopkeeper's connected Gmail account, falling back to Brevo if configured.
export async function sendGmailForUser(userId, { to, toName, subject, body, html }) {
  const supabase = getSupabase();
  const { data: user, error: userErr } = await supabase
    .from('users')
    .select('id, name, google_email, google_refresh_token')
    .eq('id', userId)
    .maybeSingle();

  if (userErr) throw userErr;
  if (!user) {
    throw new Error('Shopkeeper user not found.');
  }

  if (user.google_refresh_token) {
    const oauth2Client = createOAuthClient();
    oauth2Client.setCredentials({ refresh_token: user.google_refresh_token });

    const g = getGoogle();
    const gmail = g.gmail({ version: 'v1', auth: oauth2Client });
    const raw = buildRawMimeMessage({
      from: user.google_email || undefined,
      to,
      subject,
      body,
    });

    // Never auto-retry email sends on timeout or network ambiguity.
    const res = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw },
    });

    console.log('[Gmail] sent:', res?.data?.id, 'from:', user.google_email, 'to:', to);
    return {
      provider: 'gmail',
      from: user.google_email || null,
      messageId: res?.data?.id || null,
    };
  }

  if (process.env.BREVO_API_KEY && process.env.FROM_EMAIL) {
    const brevoRes = await sendBrevoEmail({
      to,
      toName,
      subject,
      html: html || `<pre style="font-family:sans-serif;white-space:pre-wrap;">${String(body || '')}</pre>`,
      text: body,
    });
    return {
      provider: 'brevo',
      from: process.env.FROM_EMAIL,
      messageId: brevoRes?.messageId || null,
    };
  }

  const err = new Error(
    'Gmail is not connected. Please connect your Gmail account on the Suppliers page first.'
  );
  err.isConfigError = true;
  throw err;
}
