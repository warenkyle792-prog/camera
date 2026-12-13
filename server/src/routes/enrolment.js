import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate, notFound, badRequest } from '../middleware/validate.js';
import { encryptTemplate, decryptTemplate, cosineSimilarity } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';

const router = Router();
router.use(requireAuth);

const MODEL_VERSION = 'faceapi-128d-v1';
const DIM = 128;
/** Two embeddings closer than this for different employees = likely duplicate. */
const DUPLICATE_THRESHOLD = 0.78;
const MAX_SAMPLES = 8;

const enrolSchema = z.object({
  employee_id: z.string().uuid(),
  embeddings: z
    .array(z.array(z.number().finite()).length(DIM))
    .min(1)
    .max(MAX_SAMPLES),
  quality: z.number().min(0).max(1).optional(),
});

function meanEmbedding(samples) {
  const out = new Array(DIM).fill(0);
  for (const s of samples) for (let i = 0; i < DIM; i += 1) out[i] += s[i];
  for (let i = 0; i < DIM; i += 1) out[i] /= samples.length;
  return out;
}

/**
 * POST /api/enrolment
 * Stores an encrypted facial template for an employee who has granted consent.
 */
router.post('/', requireRole('operator'), validate(enrolSchema), async (req, res, next) => {
  try {
    const { employee_id, embeddings, quality } = req.body;

    const empRows = await must(
      supabase
        .from('employees')
        .select('id,employee_number,full_name,status,consent_status,facial_enrolment_status')
        .eq('id', employee_id)
        .limit(1)
    );
    const employee = empRows[0];
    if (!employee) throw notFound('Employee not found.');
    if (employee.status !== 'active') throw badRequest('Cannot enrol a deactivated employee.', 'employee_inactive');
    if (employee.consent_status !== 'granted') {
      const err = new Error('This employee has not granted consent for facial recognition.');
      err.status = 403;
      err.code = 'consent_required';
      throw err;
    }

    const candidate = meanEmbedding(embeddings);

    // Duplicate enrolment detection against every other enrolled employee.
    const others = await must(
      supabase
        .from('face_templates')
        .select('id,employee_id,encrypted_template,employees!inner(id,employee_number,full_name)')
        .eq('is_active', true)
        .neq('employee_id', employee_id)
    );

    let best = { score: -1, employee_number: null, full_name: null };
    for (const row of others) {
      let score = 0;
      try {
        score = cosineSimilarity(candidate, decryptTemplate(row.encrypted_template));
      } catch {
        continue;
      }
      if (score > best.score) {
        best = {
          score,
          employee_number: row.employees?.employee_number ?? null,
          full_name: row.employees?.full_name ?? null,
        };
      }
    }
    if (best.score >= DUPLICATE_THRESHOLD) {
      return res.status(409).json({
        error: {
          code: 'duplicate_face',
          message: `This face already matches ${best.full_name} (${best.employee_number}) with a similarity of ${best.score.toFixed(3)}. Remove that enrolment first if this is a mistake.`,
          conflict: { employee_number: best.employee_number, full_name: best.full_name, similarity: Number(best.score.toFixed(4)) },
        },
      });
    }

    await supabase.from('face_templates').update({ is_active: false }).eq('employee_id', employee_id);

    const row = await must(
      supabase
        .from('face_templates')
        .insert({
          employee_id,
          encrypted_template: encryptTemplate(candidate),
          model_version: MODEL_VERSION,
          embedding_dim: DIM,
          quality_score: quality ?? null,
          sample_count: embeddings.length,
          is_active: true,
        })
        .select('id,employee_id,model_version,quality_score,sample_count,created_at')
        .single()
    );

    await supabase
      .from('employees')
      .update({ facial_enrolment_status: 'enrolled' })
      .eq('id', employee_id);

    await audit({
      actor: req.user,
      action: 'enrolment.create',
      targetType: 'employee',
      targetId: employee_id,
      detail: { samples: embeddings.length, quality: quality ?? null },
      ip: req.ip,
    });

    return res.status(201).json({
      template: row,
      employee: { id: employee.id, employee_number: employee.employee_number, full_name: employee.full_name },
    });
  } catch (err) {
    return next(err);
  }
});

/** GET /api/enrolment/:employeeId — enrolment state (never the embedding) */
router.get('/:employeeId', async (req, res, next) => {
  try {
    const rows = await must(
      supabase
        .from('face_templates')
        .select('id,model_version,embedding_dim,quality_score,sample_count,is_active,created_at')
        .eq('employee_id', req.params.employeeId)
        .eq('is_active', true)
        .limit(1)
    );
    const emp = await must(
      supabase.from('employees').select('id,consent_status,facial_enrolment_status').eq('id', req.params.employeeId).limit(1)
    );
    if (!emp[0]) throw notFound('Employee not found.');
    res.json({
      enrolled: Boolean(rows[0]),
      consent_status: emp[0].consent_status,
      facial_enrolment_status: emp[0].facial_enrolment_status,
      template: rows[0] ?? null,
    });
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/enrolment/:employeeId — removes biometric data only */
router.delete('/:employeeId', requireRole('operator'), async (req, res, next) => {
  try {
    const { error } = await supabase.from('face_templates').delete().eq('employee_id', req.params.employeeId);
    if (error) throw error;
    await supabase.from('employees').update({ facial_enrolment_status: 'not_enrolled' }).eq('id', req.params.employeeId);
    await audit({ actor: req.user, action: 'enrolment.delete', targetType: 'employee', targetId: req.params.employeeId, ip: req.ip });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
