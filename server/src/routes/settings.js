import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { audit } from '../lib/audit.js';
import { invalidateAttendanceSettings } from '../lib/attendance.js';

const router = Router();
router.use(requireAuth);

/** GET /api/settings */
router.get('/', async (req, res, next) => {
  try {
    const rows = await must(supabase.from('system_settings').select('key,value,description,updated_at').order('key'));
    const settings = {};
    for (const r of rows) settings[r.key] = r.value;
    res.json({ settings, raw: rows });
  } catch (err) {
    next(err);
  }
});

const patchSchema = z.object({
  settings: z.record(
    z.string().min(1).max(80),
    z.union([z.number(), z.boolean(), z.string().max(200)])
  ),
});

/** PUT /api/settings — admin only */
router.put('/', requireRole('admin'), validate(patchSchema), async (req, res, next) => {
  try {
    const entries = Object.entries(req.body.settings);
    const allowed = new Set([
      'recognition.threshold',
      'recognition.cooldown_ms',
      'recognition.min_face_px',
      'recognition.max_faces',
      'processing.target_fps',
      'processing.width',
      'processing.height',
      'retention.recognition_days',
      'retention.attendance_days',
      'attendance.timezone',
      'attendance.confirm_ms',
      'attendance.cooldown_ms',
      'attendance.overtime_after_minutes',
    ]);
    const disallowed = entries.filter(([k]) => !allowed.has(k));
    if (disallowed.length) {
      return res.status(422).json({
        error: { code: 'unknown_setting', message: `Not a configurable setting: ${disallowed.map(([k]) => k).join(', ')}` },
      });
    }
    // The organisation timezone must be a real IANA zone — every working-day
    // and lateness calculation is derived from it.
    const tz = entries.find(([k]) => k === 'attendance.timezone');
    if (tz) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: String(tz[1]) });
      } catch {
        return res.status(422).json({
          error: { code: 'invalid_timezone', message: `${tz[1]} is not a recognised IANA timezone (e.g. Africa/Nairobi).` },
        });
      }
    }
    for (const [key, value] of entries) {
      const { error } = await supabase
        .from('system_settings')
        .update({ value, updated_at: new Date().toISOString() })
        .eq('key', key);
      if (error) throw error;
    }
    invalidateAttendanceSettings();
    await audit({ actor: req.user, action: 'settings.update', targetType: 'system_settings', detail: req.body.settings, ip: req.ip });
    const rows = await must(supabase.from('system_settings').select('key,value,description,updated_at').order('key'));
    const settings = {};
    for (const r of rows) settings[r.key] = r.value;
    return res.json({ settings, raw: rows });
  } catch (err) {
    return next(err);
  }
});

/** GET /api/settings/audit — recent audit trail (admin) */
router.get('/audit', requireRole('admin'), async (req, res, next) => {
  try {
    const limit = Math.min(500, Number(req.query.limit) || 100);
    const rows = await must(
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(limit)
    );
    res.json({ rows });
  } catch (err) {
    next(err);
  }
});

export default router;
