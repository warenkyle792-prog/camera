import rateLimit from 'express-rate-limit';

/** General API limiter. */
export const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many requests. Slow down and try again.' } },
});

/** Stricter limiter for credential endpoints. */
export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: { code: 'rate_limited', message: 'Too many sign-in attempts. Try again in a few minutes.' } },
});

/** Limiter for bulk event ingestion from the vision pipeline. */
export const ingestLimiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Event ingestion rate exceeded.' } },
});

/**
 * Signalling polls. These are paced by the client and carry the WebRTC
 * handshake, so they must never be starved by unrelated traffic — otherwise
 * the camera link silently dies mid-session.
 */
export const signalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 150,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Signalling rate exceeded. Slow down and retry.' } },
});

/** Limiter for the public phone-camera pairing claim endpoint. */
export const pairLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many pairing attempts. Wait a minute and scan again.' } },
});
