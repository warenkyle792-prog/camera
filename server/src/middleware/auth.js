import jwt from 'jsonwebtoken';
import { config } from '../config.js';

const SESSION_HOURS = 12;

export function signToken(user) {
  if (!config.jwtSecret) {
    const err = new Error('JWT_SECRET is not configured.');
    err.status = 500;
    throw err;
  }
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, name: user.full_name ?? null },
    config.jwtSecret,
    { expiresIn: `${SESSION_HOURS}h`, issuer: 'rada-ai-vision' }
  );
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: { code: 'unauthorized', message: 'Authentication required.' } });
  try {
    const payload = jwt.verify(token, config.jwtSecret, { issuer: 'rada-ai-vision' });
    req.user = { id: payload.sub, email: payload.email, role: payload.role, name: payload.name };
    return next();
  } catch {
    return res.status(401).json({ error: { code: 'invalid_token', message: 'Session expired or invalid. Please sign in again.' } });
  }
}

const ROLE_RANK = { viewer: 1, operator: 2, admin: 3 };

/** requireRole('operator') allows operator and admin. */
export function requireRole(minRole) {
  const min = ROLE_RANK[minRole] ?? 3;
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: { code: 'unauthorized', message: 'Authentication required.' } });
    if ((ROLE_RANK[req.user.role] ?? 0) < min) {
      return res.status(403).json({ error: { code: 'forbidden', message: 'You do not have permission to perform this action.' } });
    }
    return next();
  };
}
