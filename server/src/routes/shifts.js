import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate, notFound, badRequest } from '../middleware/validate.js';
import { audit } from '../lib/audit.js';

const router = Router();
router.use(requireAuth);

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS_RE = /^(mon|tue|wed|thu|fri|sat|sun)(,(mon|tue|wed|thu|fri|sat|sun))*$/;

const shiftSchema = z.object({
  shift_name: z.string().trim().min(2).max(60),
  start_time: z.string().regex(TIME_RE, 'Use 24-hour HH:MM, e.g. 08:00'),
  end_time: z.string().regex(TIME_RE, 'Use 24-hour HH:MM, e.g. 17:00'),
  grace_period: z.number().int().min(0).max(180).default(0),
  working_days: z
    .string()
    .regex(DAYS_RE, 'Comma-separated lowercase weekday abbreviations, e.g. mon,tue,wed')
    .default('mon,tue,wed,thu,fri'),
});

const patchSchema = shiftSchema.partial();

const COLUMNS = 'id,shift_name,start_time,end_time,grace_period,working_days,created_at';

/** GET /api/shifts */
router.get('/', async (req, res, next) => {
  try {
    const rows = await must(supabase.from('shifts').select(COLUMNS).order('start_time'));
    // employee counts are a single grouped query, not N+1
    const { data: counts, error } = await supabase
      .from('employees')
      .select('shift_id')
      .eq('status', 'active');
    if (error) throw error;
    const tally = {};
    for (const row of counts ?? []) {
      const key = row.shift_id ?? 'none';
      tally[key] = (tally[key] ?? 0) + 1;
    }
    res.json({
      shifts: rows.map((s) => ({ ...s, employee_count: tally[s.id] ?? 0 })),
      unassigned_count: tally.none ?? 0,
    });
  } catch (err) {
    next(err);
  }
});

/** POST /api/shifts */
router.post('/', requireRole('operator'), validate(shiftSchema), async (req, res, next) => {
  try {
    const row = await must(supabase.from('shifts').insert(req.body).select(COLUMNS).single());
    await audit({
      actor: req.user,
      action: 'shift.create',
      targetType: 'shift',
      targetId: row.id,
      detail: { name: row.shift_name, start: row.start_time, end: row.end_time },
      ip: req.ip,
    });
    res.status(201).json({ shift: { ...row, employee_count: 0 } });
  } catch (err) {
    if (err?.code === '23505') throw badRequest('A shift with that name already exists.', 'duplicate_shift_name');
    next(err);
  }
});

/** PATCH /api/shifts/:id */
router.patch('/:id', requireRole('operator'), validate(patchSchema), async (req, res, next) => {
  try {
    const rows = await must(
      supabase.from('shifts').update(req.body).eq('id', req.params.id).select(COLUMNS).limit(1)
    );
    if (!rows[0]) throw notFound('Shift not found.');
    await audit({
      actor: req.user,
      action: 'shift.update',
      targetType: 'shift',
      targetId: rows[0].id,
      detail: req.body,
      ip: req.ip,
    });
    res.json({ shift: rows[0] });
  } catch (err) {
    if (err?.code === '23505') throw badRequest('A shift with that name already exists.', 'duplicate_shift_name');
    next(err);
  }
});

/** DELETE /api/shifts/:id — employees keep their history, shift_id becomes null */
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const rows = await must(supabase.from('shifts').select('*').eq('id', req.params.id).limit(1));
    if (!rows[0]) throw notFound('Shift not found.');
    const { error } = await supabase.from('shifts').delete().eq('id', req.params.id);
    if (error) throw error;
    await audit({
      actor: req.user,
      action: 'shift.delete',
      targetType: 'shift',
      targetId: req.params.id,
      detail: { name: rows[0].shift_name },
      ip: req.ip,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
