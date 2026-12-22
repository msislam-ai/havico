import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/errors.js';

const router = Router();
router.use(requireAuth);

const tokenSchema = z.object({
  token: z.string().trim().min(20).max(4096),
}).strict();

router.post(
  '/',
  validate(tokenSchema),
  asyncHandler(async (req, res) => {
    const token = req.body.token;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await pool.execute(
      `INSERT INTO push_subscriptions (user_id, token_hash, token)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), token = VALUES(token)`,
      [req.user.id, tokenHash, token]
    );
    res.status(204).end();
  })
);

router.post(
  '/remove',
  validate(tokenSchema),
  asyncHandler(async (req, res) => {
    const tokenHash = createHash('sha256').update(req.body.token).digest('hex');
    await pool.execute(
      'DELETE FROM push_subscriptions WHERE user_id = ? AND token_hash = ?',
      [req.user.id, tokenHash]
    );
    res.status(204).end();
  })
);

export default router;
