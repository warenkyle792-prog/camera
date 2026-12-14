import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate, notFound } from '../middleware/validate.js';
import { audit } from '../lib/audit.js';

const router = Router();
router.use(requireAuth);

const createSchema = z.object({
  camera_name: z.string().trim().min(2).max(80),
  location: z.string().trim().max(120).optional().nullable(),
  device_id: z.string().trim().max(200).optional().nullable(),
  // Physical MediaDevices binding for this station: a USB webcam, capture
  // card or the built-in camera. null = browser default. Kept separate from
  // device_id, which stays the app-level source sentinel (rada.laptop /
  // rada.phone) that the rest of the code keys off.
  capture_device_id: z.string().trim().max(200).optional().nullable(),
  capture_label: z.string().trim().max(160).optional().nullable(),
  camera_kind: z.enum(['webcam', 'usb', 'ip', 'virtual']).default('webcam'),
  width: z.number().int().min(160).max(3840).default(640),
  height: z.number().int().min(120).max(2160).default(480),
  fps: z.number().int().min(1).max(60).default(15),
  status: z.enum(['active', 'inactive', 'error']).default('inactive'),
  camera_role: z.enum(['entrance', 'exit', 'general']).default('general'),
});

const patchSchema = createSchema.partial();

/** GET /api/cameras */
router.get('/', async (req, res, next) => {
  try {
    const rows = await must(supabase.from('cameras').select('*').order('created_at', { ascending: false }));
    res.json({ cameras: rows });
  } catch (err) {
    next(err);
  }
});

/** POST /api/cameras */
router.post('/', requireRole('operator'), validate(createSchema), async (req, res, next) => {
  try {
    const row = await must(supabase.from('cameras').insert(req.body).select('*').single());
    await audit({ actor: req.user, action: 'camera.create', targetType: 'camera', targetId: row.id, detail: { name: row.camera_name }, ip: req.ip });
    res.status(201).json({ camera: row });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/cameras/:id */
router.patch('/:id', requireRole('operator'), validate(patchSchema), async (req, res, next) => {
  try {
    const rows = await must(
      supabase.from('cameras').update(req.body).eq('id', req.params.id).select('*').limit(1)
    );
    if (!rows[0]) throw notFound('Camera not found.');
    await audit({ actor: req.user, action: 'camera.update', targetType: 'camera', targetId: req.params.id, detail: req.body, ip: req.ip });
    res.json({ camera: rows[0] });
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/cameras/:id */
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const rows = await must(supabase.from('cameras').select('*').eq('id', req.params.id).limit(1));
    if (!rows[0]) throw notFound('Camera not found.');
    const { error } = await supabase.from('cameras').delete().eq('id', req.params.id);
    if (error) throw error;
    await audit({ actor: req.user, action: 'camera.delete', targetType: 'camera', targetId: req.params.id, detail: { name: rows[0].camera_name }, ip: req.ip });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
