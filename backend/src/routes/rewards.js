import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/errors.js';
import { getRewardHistory, getRewardsOverview } from '../services/rewards.js';

const router = Router();
router.use(requireAuth);

const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
}).strict();

router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const overview = await getRewardsOverview(req.user.id, req.user.timezone);
    res.json(overview);
  })
);

router.get(
  '/achievements',
  asyncHandler(async (req, res) => {
    const overview = await getRewardsOverview(req.user.id, req.user.timezone);
    res.json({
      summary: overview.summary,
      achievements: overview.achievements,
      unlocked_achievements: overview.unlocked_achievements,
      upcoming_milestones: overview.upcoming_milestones,
    });
  })
);

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const events = await getRewardHistory(req.user.id, parsed.data.limit);
    res.json({ events });
  })
);

export default router;
