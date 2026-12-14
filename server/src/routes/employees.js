import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate, notFound, badRequest } from '../middleware/validate.js';
import { audit } from '../lib/audit.js';
import { config } from '../config.js';

const router = Router();
router.use(requireAuth);

const EMPLOYEE_COLUMNS =
  'id,employee_number,full_name,department,job_title,email,phone,profile_image,shift_id,facial_enrolment_status,status,consent_status,consent_granted_at,consent_withdrawn_at,alternative_id,created_at,updated_at';

const createSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  department: z.string().trim().min(1).max(80).default('Unassigned'),
  job_title: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().toLowerCase().email().max(200).optional().nullable().or(z.literal('')),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+()\- .]{5,25}$/, 'Phone must be 5-25 characters of digits, +, (, ), - or space')
    .optional()
    .nullable()
    .or(z.literal('')),
  consent_status: z.enum(['not_requested', 'granted', 'denied']).default('not_requested'),
  alternative_id: z.string().trim().max(60).optional().nullable(),
  shift_id: z.string().uuid().optional().nullable(),
});

const patchSchema = z.object({
  full_name: z.string().trim().min(2).max(120).optional(),
  department: z.string().trim().min(1).max(80).optional(),
  job_title: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().toLowerCase().email().max(200).optional().nullable().or(z.literal('')),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+()\- .]{5,25}$/)
    .optional()
    .nullable()
    .or(z.literal('')),
  status: z.enum(['active', 'deactivated']).optional(),
  alternative_id: z.string().trim().max(60).optional().nullable(),
  shift_id: z.string().uuid().optional().nullable(),
});

function normalise(row) {
  if (!row) return row;
  return { ...row, email: row.email || null, phone: row.phone || null, job_title: row.job_title || null };
}

/** GET /api/employees — searchable, filterable list */
router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size) || 25));
    const from = (page - 1) * pageSize;

    let query = supabase
      .from('employees')
      .select(`${EMPLOYEE_COLUMNS}, shifts(id,shift_name,start_time,end_time)`, { count: 'exact' });
    const q = String(req.query.q || '').trim();
    if (q) {
      const escaped = q.replace(/[%_,()]/g, ' ');
      query = query.or(
        `full_name.ilike.%${escaped}%,employee_number.ilike.%${escaped}%,email.ilike.%${escaped}%,job_title.ilike.%${escaped}%`
      );
    }
    if (req.query.department) query = query.eq('department', String(req.query.department));
    if (req.query.status) query = query.eq('status', String(req.query.status));
    if (req.query.consent_status) query = query.eq('consent_status', String(req.query.consent_status));
    if (req.query.enrolment) query = query.eq('facial_enrolment_status', String(req.query.enrolment));

    const sort = String(req.query.sort || 'created_at');
    const allowedSort = new Set(['created_at', 'full_name', 'department', 'employee_number', 'updated_at']);
    query = query.order(allowedSort.has(sort) ? sort : 'created_at', { ascending: String(req.query.order || 'desc') === 'asc' });
    query = query.range(from, from + pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw error;
    res.json({
      employees: (data || []).map(normalise),
      total: count ?? 0,
      page,
      page_size: pageSize,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/employees/facets — distinct departments for filters */
router.get('/facets', async (req, res, next) => {
  try {
    const rows = await must(
      supabase.from('employees').select('department,status,consent_status,facial_enrolment_status')
    );
    const uniq = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort();
    const counts = (key) =>
      rows.reduce((acc, r) => {
        const v = r[key] ?? 'unknown';
        acc[v] = (acc[v] || 0) + 1;
        return acc;
      }, {});
    res.json({
      departments: uniq('department'),
      status_counts: counts('status'),
      consent_counts: counts('consent_status'),
      enrolment_counts: counts('facial_enrolment_status'),
      total: rows.length,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/employees/:id */
router.get('/:id', async (req, res, next) => {
  try {
    const rows = await must(
      supabase
        .from('employees')
        .select(`${EMPLOYEE_COLUMNS}, shifts(id,shift_name,start_time,end_time), face_templates(id,model_version,quality_score,sample_count,created_at)`)
        .eq('id', req.params.id).limit(1)
    );
    if (!rows[0]) throw notFound('Employee not found.');
    res.json({ employee: normalise(rows[0]) });
  } catch (err) {
    next(err);
  }
});

/** POST /api/employees */
router.post('/', requireRole('operator'), validate(createSchema), async (req, res, next) => {
  try {
    const body = { ...req.body };
    if (body.email === '') body.email = null;
    if (body.phone === '') body.phone = null;
    if (body.consent_status === 'granted') body.consent_granted_at = new Date().toISOString();
    const row = await must(
      supabase.from('employees').insert(body).select(EMPLOYEE_COLUMNS).single()
    );
    await audit({ actor: req.user, action: 'employee.create', targetType: 'employee', targetId: row.id, detail: { employee_number: row.employee_number }, ip: req.ip });
    res.status(201).json({ employee: normalise(row) });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/employees/:id */
router.patch('/:id', requireRole('operator'), validate(patchSchema), async (req, res, next) => {
  try {
    const body = { ...req.body };
    if (body.email === '') body.email = null;
    if (body.phone === '') body.phone = null;
    const rows = await must(
      supabase.from('employees').update(body).eq('id', req.params.id).select(EMPLOYEE_COLUMNS).limit(1)
    );
    if (!rows[0]) throw notFound('Employee not found.');
    await audit({ actor: req.user, action: 'employee.update', targetType: 'employee', targetId: req.params.id, detail: body, ip: req.ip });
    res.json({ employee: normalise(rows[0]) });
  } catch (err) {
    next(err);
  }
});

const consentSchema = z.object({
  consent_status: z.enum(['granted', 'denied', 'withdrawn', 'not_requested']),
});

/** POST /api/employees/:id/consent — consent management incl. withdrawal */
router.post('/:id/consent', requireRole('operator'), validate(consentSchema), async (req, res, next) => {
  try {
    const { consent_status } = req.body;
    const now = new Date().toISOString();
    const patch = { consent_status };
    if (consent_status === 'granted') {
      patch.consent_granted_at = now;
      patch.consent_withdrawn_at = null;
    } else if (consent_status === 'withdrawn') {
      patch.consent_withdrawn_at = now;
    }

    const rows = await must(
      supabase.from('employees').update(patch).eq('id', req.params.id).select(EMPLOYEE_COLUMNS).limit(1)
    );
    if (!rows[0]) throw notFound('Employee not found.');

    // Withdrawing or denying consent removes the biometric template immediately.
    if (consent_status === 'withdrawn' || consent_status === 'denied') {
      await supabase.from('face_templates').update({ is_active: false }).eq('employee_id', req.params.id);
      await supabase
        .from('employees')
        .update({ facial_enrolment_status: 'not_enrolled' })
        .eq('id', req.params.id);
    }
    await audit({
      actor: req.user,
      action: 'employee.consent',
      targetType: 'employee',
      targetId: req.params.id,
      detail: { consent_status },
      ip: req.ip,
    });
    res.json({ employee: normalise(rows[0]) });
  } catch (err) {
    next(err);
  }
});

const photoSchema = z.object({
  file_name: z.string().trim().min(1).max(120),
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  data_base64: z.string().min(16).max(Math.ceil((config.maxUploadBytes * 4) / 3) + 1024),
});

/** POST /api/employees/:id/photo — stores the image in a private bucket */
router.post('/:id/photo', requireRole('operator'), validate(photoSchema), async (req, res, next) => {
  try {
    const empRows = await must(supabase.from('employees').select('id,profile_image').eq('id', req.params.id).limit(1));
    if (!empRows[0]) throw notFound('Employee not found.');

    const raw = req.body.data_base64.replace(/^data:[^,]+,/, '');
    const buffer = Buffer.from(raw, 'base64');
    if (buffer.length === 0) throw badRequest('Image data could not be decoded.', 'bad_image');
    if (buffer.length > config.maxUploadBytes) {
      const err = new Error('Image exceeds the 5 MB limit.');
      err.status = 413;
      err.code = 'payload_too_large';
      throw err;
    }

    const ext = req.body.content_type === 'image/png' ? 'png' : req.body.content_type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${req.params.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error } = await supabase.storage.from('profile-images').upload(path, buffer, {
      contentType: req.body.content_type,
      upsert: false,
    });
    if (error) throw error;

    if (empRows[0].profile_image) {
      await supabase.storage.from('profile-images').remove([empRows[0].profile_image]);
    }
    const updated = await must(
      supabase.from('employees').update({ profile_image: path }).eq('id', req.params.id).select('id,profile_image').single()
    );
    await audit({ actor: req.user, action: 'employee.photo_upload', targetType: 'employee', targetId: req.params.id, ip: req.ip });
    res.json({ employee: updated });
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/employees/:id/photo — clears the profile photo (record is kept) */
router.delete('/:id/photo', requireRole('operator'), async (req, res, next) => {
  try {
    const rows = await must(
      supabase.from('employees').select('id,profile_image').eq('id', req.params.id).limit(1)
    );
    if (!rows[0]) throw notFound('Employee not found.');
    const objectPath = rows[0].profile_image;
    if (!objectPath) throw notFound('No profile photo on file.');

    const { error } = await supabase.from('employees').update({ profile_image: null }).eq('id', req.params.id);
    if (error) throw error;
    await supabase.storage.from('profile-images').remove([objectPath]);

    await audit({ actor: req.user, action: 'employee.photo_remove', targetType: 'employee', targetId: req.params.id, ip: req.ip });
    res.json({ ok: true, employee: { id: req.params.id, profile_image: null } });
  } catch (err) {
    next(err);
  }
});

/** GET /api/employees/:id/photo — streams the private image (no public URL) */
router.get('/:id/photo', async (req, res, next) => {
  try {
    const rows = await must(supabase.from('employees').select('profile_image').eq('id', req.params.id).limit(1));
    const objectPath = rows[0]?.profile_image;
    if (!objectPath) throw notFound('No profile photo on file.');
    const { data, error } = await supabase.storage.from('profile-images').download(objectPath);
    if (error || !data) throw notFound('Profile photo could not be read.');
    const type = objectPath.endsWith('.png') ? 'image/png' : objectPath.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    const buf = Buffer.from(await data.arrayBuffer());
    res.set('Content-Type', type).set('Cache-Control', 'private, max-age=300').send(buf);
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/employees/:id
 * Removes the employee record and every associated biometric template and
 * profile photo. Event history is retained with employee_id set to NULL so
 * that reporting stays auditable.
 */
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const rows = await must(
      supabase.from('employees').select('id,employee_number,full_name,profile_image').eq('id', req.params.id).limit(1)
    );
    const emp = rows[0];
    if (!emp) throw notFound('Employee not found.');

    await supabase.from('face_templates').delete().eq('employee_id', emp.id);
    const { error } = await supabase.from('employees').delete().eq('id', emp.id);
    if (error) throw error;
    if (emp.profile_image) await supabase.storage.from('profile-images').remove([emp.profile_image]);

    await audit({
      actor: req.user,
      action: 'employee.delete',
      targetType: 'employee',
      targetId: emp.id,
      detail: { employee_number: emp.employee_number, full_name: emp.full_name },
      ip: req.ip,
    });
    res.json({ ok: true, deleted: { id: emp.id, employee_number: emp.employee_number } });
  } catch (err) {
    next(err);
  }
});

export default router;
