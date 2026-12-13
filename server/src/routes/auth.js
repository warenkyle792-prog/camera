import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { hashPassword, verifyPassword, randomId } from '../lib/crypto.js';
import { signToken, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { audit } from '../lib/audit.js';

const router = Router();

const MAX_FAILED = 8;
const LOCK_MINUTES = 15;

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1).max(200),
  new_password: z.string().min(8).max(200),
});

const createAdminSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
  full_name: z.string().trim().min(2).max(120),
});

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    full_name: row.full_name,
    status: row.status,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
  };
}

/** GET /api/auth/state — tells the login screen whether setup is required. */
router.get('/state', async (req, res, next) => {
  try {
    const { count, error } = await supabase.from('user_accounts').select('id', { count: 'exact', head: true });
    if (error) throw error;
    res.json({ needs_bootstrap: !count });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/bootstrap
 * Creates the very first administrator when no accounts exist yet.
 * Locked permanently once at least one account exists.
 */
router.post('/bootstrap', validate(createAdminSchema), async (req, res, next) => {
  try {
    const { count, error: countError } = await supabase
      .from('user_accounts')
      .select('id', { count: 'exact', head: true });
    if (countError) throw countError;
    if ((count ?? 0) > 0) {
      return res.status(403).json({
        error: { code: 'already_initialised', message: 'An administrator account already exists.' },
      });
    }
    const row = await must(
      supabase
        .from('user_accounts')
        .insert({
          email: req.body.email,
          password_hash: hashPassword(req.body.password),
          full_name: req.body.full_name,
          role: 'admin',
          status: 'active',
        })
        .select('*')
        .single()
    );
    await audit({ actor: row, action: 'auth.bootstrap', targetType: 'user_account', targetId: row.id, ip: req.ip });
    const token = signToken(row);
    return res.status(201).json({ token, user: publicUser(row) });
  } catch (err) {
    return next(err);
  }
});

/** POST /api/auth/login */
router.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const rows = await must(supabase.from('user_accounts').select('*').eq('email', email).limit(1));
    const user = rows[0];

    if (!user) {
      // Constant-ish work to avoid a trivially observable timing difference.
      verifyPassword(password, hashPassword(randomId()));
      return res.status(401).json({ error: { code: 'invalid_credentials', message: 'Email or password is incorrect.' } });
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return res.status(423).json({
        error: { code: 'locked', message: 'Account temporarily locked after too many failed attempts.' },
      });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: { code: 'disabled', message: 'This account has been disabled.' } });
    }
    if (!verifyPassword(password, user.password_hash)) {
      const failed = (user.failed_login_attempts || 0) + 1;
      const patch = { failed_login_attempts: failed };
      if (failed >= MAX_FAILED) {
        patch.locked_until = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString();
        patch.failed_login_attempts = 0;
      }
      await supabase.from('user_accounts').update(patch).eq('id', user.id);
      await audit({ actor: user, action: 'auth.login_failed', targetType: 'user_account', targetId: user.id, ip: req.ip });
      return res.status(401).json({ error: { code: 'invalid_credentials', message: 'Email or password is incorrect.' } });
    }

    await supabase
      .from('user_accounts')
      .update({ failed_login_attempts: 0, locked_until: null, last_login_at: new Date().toISOString() })
      .eq('id', user.id);
    await audit({ actor: user, action: 'auth.login', targetType: 'user_account', targetId: user.id, ip: req.ip });
    return res.json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

/** GET /api/auth/me */
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const rows = await must(supabase.from('user_accounts').select('*').eq('id', req.user.id).limit(1));
    if (!rows[0]) return res.status(401).json({ error: { code: 'unauthorized', message: 'Account no longer exists.' } });
    return res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

/** POST /api/auth/change-password */
router.post('/change-password', requireAuth, validate(changePasswordSchema), async (req, res, next) => {
  try {
    const rows = await must(supabase.from('user_accounts').select('*').eq('id', req.user.id).limit(1));
    const user = rows[0];
    if (!user) return res.status(401).json({ error: { code: 'unauthorized', message: 'Account no longer exists.' } });
    if (!verifyPassword(req.body.current_password, user.password_hash)) {
      return res.status(401).json({ error: { code: 'invalid_credentials', message: 'Current password is incorrect.' } });
    }
    await supabase
      .from('user_accounts')
      .update({ password_hash: hashPassword(req.body.new_password) })
      .eq('id', user.id);
    await audit({ actor: user, action: 'auth.change_password', targetType: 'user_account', targetId: user.id, ip: req.ip });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

/** GET /api/auth/accounts — admin-only account management */
router.get('/accounts', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const rows = await must(
      supabase.from('user_accounts').select('id,email,role,full_name,status,last_login_at,created_at').order('created_at')
    );
    return res.json({ accounts: rows });
  } catch (err) {
    return next(err);
  }
});

const createAccountSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
  full_name: z.string().trim().min(2).max(120),
  role: z.enum(['admin', 'operator', 'viewer']),
});

/** POST /api/auth/accounts */
router.post('/accounts', requireAuth, requireRole('admin'), validate(createAccountSchema), async (req, res, next) => {
  try {
    const row = await must(
      supabase
        .from('user_accounts')
        .insert({ ...req.body, password_hash: hashPassword(req.body.password) })
        .select('id,email,role,full_name,status,created_at')
        .single()
    );
    await audit({ actor: req.user, action: 'auth.create_account', targetType: 'user_account', targetId: row.id, ip: req.ip });
    return res.status(201).json({ account: row });
  } catch (err) {
    return next(err);
  }
});

const patchAccountSchema = z.object({
  status: z.enum(['active', 'disabled']).optional(),
  role: z.enum(['admin', 'operator', 'viewer']).optional(),
});

/** PATCH /api/auth/accounts/:id */
router.patch('/accounts/:id', requireAuth, requireRole('admin'), validate(patchAccountSchema), async (req, res, next) => {
  try {
    if (req.params.id === req.user.id && req.body.status === 'disabled') {
      return res.status(400).json({ error: { code: 'self_lockout', message: 'You cannot disable your own account.' } });
    }
    const rows = await must(
      supabase
        .from('user_accounts')
        .update(req.body)
        .eq('id', req.params.id)
        .select('id,email,role,full_name,status')
        .limit(1)
    );
    if (!rows[0]) return res.status(404).json({ error: { code: 'not_found', message: 'Account not found.' } });
    await audit({ actor: req.user, action: 'auth.update_account', targetType: 'user_account', targetId: req.params.id, detail: req.body, ip: req.ip });
    return res.json({ account: rows[0] });
  } catch (err) {
    return next(err);
  }
});

export default router;
