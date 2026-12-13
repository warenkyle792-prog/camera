import { createClient } from '@supabase/supabase-js';
import { config } from '../config.js';

if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
}

/**
 * Server-side Supabase client.
 * Uses the service-role key, which bypasses Row Level Security. This client
 * must never be imported by anything that ships to the browser.
 */
export const supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Translate Supabase/Postgres errors into a normalised shape for the API. */
export function supabaseError(err) {
  if (!err) return null;
  const message = err.message || 'Database error';
  // Node surfaces blocked/unreachable upstreams as a bare TypeError.
  if (/fetch failed|ECONNREFUSED|ETIMEDOUT|terminated|socket hang up|network/i.test(message)) {
    return {
      status: 503,
      code: 'upstream_unreachable',
      message: 'Cannot reach the Supabase project from this environment. Check SUPABASE_URL and outbound network access.',
    };
  }
  if (err.code === '23505') return { status: 409, code: 'unique_violation', message: 'A record with that value already exists.' };
  if (err.code === '23503') return { status: 409, code: 'foreign_key_violation', message: 'A referenced record does not exist.' };
  if (err.code === '23514') return { status: 422, code: 'check_violation', message };
  if (err.code === 'PGRST116' || err.code === 'PGRST205') return { status: 404, code: 'not_found', message: 'Record not found.' };
  return { status: 500, code: 'database_error', message };
}

/** Run a Supabase query and throw a normalised error on failure. */
export async function must(promise) {
  const { data, error } = await promise;
  if (error) throw supabaseError(error);
  return data;
}
