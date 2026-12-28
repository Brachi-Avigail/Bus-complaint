import { Router } from 'express';
import usersRoutes from './users.routes.js';
import ivrRoutes from './ivr.routes.js';
import stopsRoutes from './stops.routes.js';
import authRoutes from './auth.routes.js';
import complaintsRoutes from './complaints.routes.js';
import publicRoutes from './public.routes.js';

// Main API router, mounted under /api in app.js
const router = Router();

router.use('/users', usersRoutes);
router.use('/ivr', ivrRoutes);
router.use('/stops', stopsRoutes);
router.use('/auth', authRoutes);
router.use('/complaints', complaintsRoutes);
router.use('/public', publicRoutes);

export default router;
