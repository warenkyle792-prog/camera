import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { decryptTemplate, cosineSimilarity } from '../lib/crypto.js';
import { applyAttendanceEvent, loadAttendanceSettings, resetAttendanceCooldowns } from '../lib/attendance.js';

const router = Router();
router.use(requireAuth);

/**
 * In-memory verification state. Biometric comparison happens here, on the
 * server, so encrypted templates are never sent to the browser.
 *
 * key: `${session_id}:${track_id}` -> { employeeId, score, at }
 * key: `cooldown:${employeeId}:${camera_id}` -> timestamp
 */
const verifications = new Map();
const cooldowns = new Map();
const EVENT_COOLDOWN_MS = 5000;
const DEFAULT_THRESHOLD = 0.62;

/**
 * Camera roles change rarely; cache them briefly so a face arriving every
 * 1.5 s does not turn into a database round-trip.
 */
const roleCache = new Map(); // cameraId -> { role, at }
const ROLE_TTL_MS = 15_000;

async function cameraRole(cameraId) {
  if (!cameraId) return 'general';
  const hit = roleCache.get(cameraId);
  if (hit && Date.now() - hit.at < ROLE_TTL_MS) return hit.role;
  const rows = await must(supabase.from('cameras').select('camera_role').eq('id', cameraId).limit(1));
  const role = rows[0]?.camera_role ?? 'general';
  roleCache.set(cameraId, { role, at: Date.now() });
  return role;
}

const matchSchema = z.object({
  camera_id: z.string().uuid().optional().nullable(),
  session_id: z.string().min(4).max(64),
  faces: z
    .array(
      z.object({
        track_id: z.number().int().nonnegative(),
        embedding: z.array(z.number().finite()).length(128),
        quality: z.number().min(0).max(1).optional(),
        face_px: z.number().min(0).optional(),
      })
    )
    .min(1)
    .max(8),
});

async function loadSettings() {
  const rows = await must(
    supabase.from('system_settings').select('key,value').in('key', ['recognition.threshold', 'recognition.min_face_px', 'recognition.cooldown_ms'])
  );
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    threshold: Number(map['recognition.threshold'] ?? DEFAULT_THRESHOLD),
    minFacePx: Number(map['recognition.min_face_px'] ?? 80),
    cooldownMs: Number(map['recognition.cooldown_ms'] ?? EVENT_COOLDOWN_MS),
  };
}

async function loadGallery() {
  const rows = await must(
    supabase
      .from('face_templates')
      .select(
        'id,employee_id,encrypted_template,quality_score,employees!inner(id,employee_number,full_name,department,job_title,profile_image,status,consent_status)'
      )
      .eq('is_active', true)
      .eq('employees.status', 'active')
      .eq('employees.consent_status', 'granted')
  );
  const gallery = [];
  for (const row of rows) {
    try {
      gallery.push({
        templateId: row.id,
        employeeId: row.employee_id,
        embedding: decryptTemplate(row.encrypted_template),
        employee: row.employees,
      });
    } catch {
      // A template we cannot decrypt is skipped rather than crashing the feed.
    }
  }
  return gallery;
}

/**
 * POST /api/recognition/match
 * Server-side facial identification. Writes recognition_events subject to a
 * per-employee cooldown so a stationary person does not flood the log.
 */
router.post('/match', validate(matchSchema), async (req, res, next) => {
  try {
    const { camera_id, session_id, faces } = req.body;
    const settings = await loadSettings();
    const attendanceSettings = await loadAttendanceSettings();
    const role = await cameraRole(camera_id);
    const gallery = await loadGallery();
    const now = Date.now();

    const results = [];
    const toWrite = [];

    for (const face of faces) {
      const key = `${session_id}:${face.track_id}`;

      if (face.face_px != null && face.face_px < settings.minFacePx) {
        verifications.delete(key);
        results.push({ track_id: face.track_id, status: 'rejected', reason: 'face_too_small', score: null, employee: null });
        continue;
      }
      if (face.quality != null && face.quality < 0.35) {
        verifications.delete(key);
        results.push({ track_id: face.track_id, status: 'rejected', reason: 'low_face_quality', score: null, employee: null });
        continue;
      }

      let best = null;
      for (const entry of gallery) {
        const score = cosineSimilarity(face.embedding, entry.embedding);
        if (!best || score > best.score) best = { score, entry };
      }

      if (!best || best.score < settings.threshold) {
        verifications.delete(key);
        results.push({
          track_id: face.track_id,
          status: 'unknown',
          score: best ? Number(best.score.toFixed(4)) : null,
          threshold: settings.threshold,
          employee: null,
        });
        const cdKey = `unknown:${session_id}:${face.track_id}`;
        if (!cooldowns.has(cdKey) || now - cooldowns.get(cdKey) >= settings.cooldownMs) {
          cooldowns.set(cdKey, now);
          toWrite.push({
            employee_id: null,
            camera_id: camera_id ?? null,
            verification_status: 'unknown',
            confidence_score: best ? Number(best.score.toFixed(4)) : null,
            face_quality: face.quality ?? null,
            tracking_id: face.track_id,
            session_id,
          });
        }
        continue;
      }

      const employee = best.entry.employee;
      const prev = verifications.get(key);
      const samePerson = prev?.employeeId === best.entry.employeeId;
      // `at` is the FIRST time this track was seen as this person — it is the
      // start of the recognition confirmation window, not a refresh counter.
      const firstSeenAt = samePerson ? prev.at : now;
      verifications.set(key, { employeeId: best.entry.employeeId, score: best.score, at: firstSeenAt });

      const cdKey = `verified:${best.entry.employeeId}:${camera_id ?? 'none'}`;
      const withinCooldown = cooldowns.has(cdKey) && now - cooldowns.get(cdKey) < settings.cooldownMs;

      if (!samePerson || !withinCooldown) {
        cooldowns.set(cdKey, now);
        toWrite.push({
          employee_id: best.entry.employeeId,
          camera_id: camera_id ?? null,
          verification_status: 'verified',
          confidence_score: Number(best.score.toFixed(4)),
          face_quality: face.quality ?? null,
          tracking_id: face.track_id,
          session_id,
        });
      }

      // --- attendance ------------------------------------------------------
      // The face must be held continuously for `attendance.confirm_ms` before
      // an entrance/exit camera may act on it. Nothing fires on disappearance.
      let attendance = null;
      if (role === 'entrance' || role === 'exit') {
        const held = now - firstSeenAt;
        if (held >= attendanceSettings.confirmMs) {
          attendance = await applyAttendanceEvent({
            employeeId: best.entry.employeeId,
            cameraRole: role,
            cameraId: camera_id ?? null,
            confidence: Number(best.score.toFixed(4)),
            source: 'camera',
            now,
          });
        } else {
          attendance = {
            action: 'none',
            reason: 'confirming',
            attendance: null,
            remaining_ms: attendanceSettings.confirmMs - held,
          };
        }
      }

      results.push({
        track_id: face.track_id,
        status: 'verified',
        score: Number(best.score.toFixed(4)),
        threshold: settings.threshold,
        camera_role: role,
        attendance,
        employee: {
          id: employee.id,
          employee_number: employee.employee_number,
          full_name: employee.full_name,
          department: employee.department,
          job_title: employee.job_title,
          profile_image: employee.profile_image ? `/api/employees/${employee.id}/photo` : null,
        },
      });
    }

    if (toWrite.length) {
      const { error } = await supabase.from('recognition_events').insert(toWrite);
      if (error) console.warn('[rada] recognition event write failed:', error.message);
    }

    // Opportunistic cleanup so the maps cannot grow without bound.
    if (verifications.size > 5000) {
      for (const [k, v] of verifications) if (now - v.at > 120_000) verifications.delete(k);
    }

    res.json({ results, threshold: settings.threshold, gallery_size: gallery.length });
  } catch (err) {
    next(err);
  }
});

/** POST /api/recognition/reset — clears session verification cache (camera restart) */
router.post('/reset', (req, res) => {
  verifications.clear();
  cooldowns.clear();
  resetAttendanceCooldowns();
  roleCache.clear();
  res.json({ ok: true });
});

export default router;
