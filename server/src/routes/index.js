import { Router } from 'express';
import authRoutes from './auth.js';
import employeeRoutes from './employees.js';
import enrolmentRoutes from './enrolment.js';
import recognitionRoutes from './recognition.js';
import cameraRoutes from './cameras.js';
import shiftRoutes from './shifts.js';
import attendanceRoutes from './attendance.js';
import phoneRoutes from './phone.js';
import dashboardRoutes from './dashboard.js';
import reportRoutes from './reports.js';
import settingsRoutes from './settings.js';
import { ingestLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.get('/health', (req, res) => res.json({ status: 'ok', service: 'rada-ai-vision', time: new Date().toISOString() }));

router.use('/auth', authRoutes);
router.use('/employees', employeeRoutes);
router.use('/enrolment', enrolmentRoutes);
router.use('/recognition', ingestLimiter, recognitionRoutes);
router.use('/cameras', cameraRoutes);
router.use('/shifts', shiftRoutes);
router.use('/attendance', attendanceRoutes);
router.use('/phone', phoneRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/reports', reportRoutes);
router.use('/settings', settingsRoutes);

export default router;
