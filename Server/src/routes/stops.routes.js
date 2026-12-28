import { Router } from 'express';
import * as stopsController from '../controllers/stops.controller.js';
import { publicReadLimiter } from '../middlewares/publicLimiter.js';
import { validate } from '../middlewares/validate.js';
import { stopCodeParamsSchema } from '../schemas/stop.schema.js';

const router = Router();

router.get('/:code', publicReadLimiter, validate(stopCodeParamsSchema, 'params'), stopsController.getByCode);

export default router;
