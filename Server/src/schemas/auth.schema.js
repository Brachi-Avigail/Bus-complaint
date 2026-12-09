import { z } from 'zod';

export const loginSchema = z
  .object({
    username: z.string().min(1, 'Required').max(100),
    password: z.string().min(1, 'Required').max(200),
  })
  .strict();
