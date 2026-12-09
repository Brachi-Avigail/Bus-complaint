import { Router } from 'express';
import * as usersController from '../controllers/users.controller.js';
import { validate } from '../middlewares/validate.js';
import { requireAdmin } from '../middlewares/requireAdmin.js';
import {
  createUserSchema,
  updateUserSchema,
  userIdParamsSchema,
} from '../schemas/user.schema.js';

const router = Router();

// Users hold ID numbers and phones: admins only
router.use(requireAdmin);

const validateId = validate(userIdParamsSchema, 'params');

router.get('/', usersController.getAll);
router.get('/:id', validateId, usersController.getById);
router.post('/', validate(createUserSchema), usersController.create);
router.put('/:id', validateId, validate(updateUserSchema), usersController.update);
router.delete('/:id', validateId, usersController.remove);

export default router;
