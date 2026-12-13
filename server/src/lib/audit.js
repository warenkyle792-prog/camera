import { supabase } from './supabase.js';

/** Append an entry to the audit_logs table. Never throws to the caller. */
export async function audit({ actor, action, targetType, targetId, detail = {}, ip }) {
  try {
    await supabase.from('audit_logs').insert({
      actor_email: actor?.email ?? null,
      actor_role: actor?.role ?? null,
      action,
      target_type: targetType ?? null,
      target_id: targetId == null ? null : String(targetId),
      detail,
      ip_address: ip ?? null,
    });
  } catch (err) {
    console.warn('[rada] audit log write failed:', err?.message ?? err);
  }
}
