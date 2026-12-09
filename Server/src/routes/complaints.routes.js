import { Router } from 'express';
import * as complaintsController from '../controllers/complaints.controller.js';
import { validate } from '../middlewares/validate.js';
import { requireAdmin } from '../middlewares/requireAdmin.js';
import { exportQuerySchema, listQuerySchema, sinceQuerySchema } from '../schemas/complaints.schema.js';

// Admin dashboard, mounted at /api/complaints. Every route needs a valid admin token (401 otherwise).
const router = Router();

router.use(requireAdmin);

router.get('/', validate(listQuerySchema, 'query'), complaintsController.list);
router.get('/export', validate(exportQuerySchema, 'query'), complaintsController.exportAll);
router.get('/filters', complaintsController.filterOptions);
router.get('/since', validate(sinceQuerySchema, 'query'), complaintsController.since);
router.get('/stream', complaintsController.stream);

export default router;
