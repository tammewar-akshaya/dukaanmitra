import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { getSupabase } from './db.js';

const RegisterSchema = z.object({
  name: z.string().trim().min(1, 'Name, email, and password are required.').max(100),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

const LoginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET must be set in server/.env');
  }
  return secret;
}

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name },
    getJwtSecret(),
    { expiresIn: '7d' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, getJwtSecret());
}

export async function registerUser(input) {
  const normalized = {
    name: typeof input?.name === 'string' && input.name.trim() ? input.name : input?.shopName,
    email: input?.email,
    password: input?.password,
  };

  if (
    typeof normalized.name !== 'string' ||
    !normalized.name.trim() ||
    typeof normalized.email !== 'string' ||
    !normalized.email.trim() ||
    typeof normalized.password !== 'string' ||
    !normalized.password
  ) {
    const err = new Error('Name, email, and password are required.');
    err.status = 400;
    throw err;
  }

  const parsed = RegisterSchema.safeParse(normalized);
  if (!parsed.success) {
    const err = new Error(parsed.error.issues[0]?.message || 'Invalid registration data');
    err.status = 400;
    throw err;
  }

  const { name, email, password } = parsed.data;
  const supabase = getSupabase();

  const { data: existing, error: findErr } = await supabase
    .from('users')
    .select('id')
    .eq('email', email)
    .maybeSingle();

  if (findErr) throw findErr;
  if (existing) {
    const err = new Error('An account with this email already exists');
    err.status = 409;
    throw err;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const { data: user, error: insertErr } = await supabase
    .from('users')
    .insert({ name, email, password_hash: passwordHash })
    .select('id, name, email, created_at')
    .single();

  if (insertErr) throw insertErr;

  const token = signToken(user);
  return { user, token };
}

export async function loginUser(input) {
  const parsed = LoginSchema.safeParse(input);
  if (!parsed.success) {
    const err = new Error(parsed.error.issues[0]?.message || 'Invalid login data');
    err.status = 400;
    throw err;
  }

  const { email, password } = parsed.data;
  const supabase = getSupabase();

  const { data: user, error: findErr } = await supabase
    .from('users')
    .select('id, name, email, password_hash')
    .eq('email', email)
    .maybeSingle();

  if (findErr) throw findErr;
  if (!user) {
    const err = new Error('Invalid email or password');
    err.status = 401;
    throw err;
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    const err = new Error('Invalid email or password');
    err.status = 401;
    throw err;
  }

  const safeUser = { id: user.id, name: user.name, email: user.email };
  const token = signToken(safeUser);
  return { user: safeUser, token };
}

// Express middleware that verifies JWT and attaches req.user.
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const payload = verifyToken(token);
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session. Please login again.' });
  }
}
