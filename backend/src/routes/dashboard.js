import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/errors.js';
import {
  addDays,
  calculateHabitMissedInfo,
  calculateHabitStats,
  createdLocalDate,
  isHabitScheduled,
  localDateInZone,
  rankTodayHabits,
  weekStart,
} from '../services/habits.js';
import { getCalendarItems } from '../services/calendarData.js';
import { getAvailableSlots, suggestTasks } from '../services/dailyPlanner.js';
import { getHistoricalProgress } from '../services/dashboardHistory.js';
import {
  buildImportantToday,
  buildNeedsAttention,
  buildRecentActivity,
  buildTodaysFocus,
  buildUpcoming,
} from '../services/dashboardIntelligence.js';

const router = Router();
router.use(requireAuth);

const historyQuerySchema = z.object({
  period: z.enum(['day', 'week', 'month']).default('week'),
  days: z.coerce.number().int().min(7).max(90).optional(),
}).strict();

function targetDaysFromMask(mask) {
  return Array.from({ length: 7 }, (_, day) => day).filter((day) => (Number(mask || 0) & (1 << day)) !== 0);
}

function publicHabit(row, timeZone) {
  return {
    ...row,
    id: String(row.id),
    days_of_week: Number(row.days_of_week || 0),
    target_days: targetDaysFromMask(row.days_of_week),
    weekly_target: row.weekly_target === null ? null : Number(row.weekly_target),
    archived: Boolean(row.archived),
    created_local_date: createdLocalDate(row.created_at, timeZone),
  };
}

function publicTask(task) {
  return { ...task, status: task.status === 'todo' ? 'pending' : task.status };
}

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const timeZone = req.user.timezone || 'UTC';
    const days = parsed.data.days || (parsed.data.period === 'day' ? 7 : parsed.data.period === 'week' ? 7 : 30);
    const history = await getHistoricalProgress(req.user.id, timeZone, { days });
    res.json({
      period: parsed.data.period,
      ...history,
    });
  })
);

router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const timeZone = req.user.timezone || 'UTC';
    const today = localDateInZone(new Date(), timeZone);
    const throughDate = addDays(today, 30);
    const activitySince = addDays(today, -14);

    const [
      preferencesRows,
      taskCountsRows,
      activeTasksRows,
      recentTasksRows,
      habitRows,
      habitLogRows,
      recentHabitLogsRows,
      goalRows,
      projectRows,
      examRows,
      eventRows,
      calendarItems,
      history,
    ] = await Promise.all([
      query(
        'SELECT week_starts_on, pomodoro_focus_min, daily_focus_target_min FROM user_preferences WHERE user_id = ? LIMIT 1',
        [userId]
      ),
      query(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(status = 'completed'), 0) AS completed,
           COALESCE(SUM(status <> 'completed'), 0) AS remaining,
           COALESCE(SUM(due_date = ?), 0) AS today_total,
           COALESCE(SUM(due_date = ? AND status = 'completed'), 0) AS today_completed,
           COALESCE(SUM(due_date = ? AND status <> 'completed'), 0) AS today_remaining,
           COALESCE(SUM(due_date < ? AND status <> 'completed'), 0) AS overdue
         FROM tasks WHERE user_id = ?`,
        [today, today, today, today, userId]
      ),
      query(
        `SELECT t.id, t.title, t.priority, t.status, t.due_date, t.estimated_min,
                t.category, t.project_id, p.name AS project_name,
                t.created_at, t.updated_at, t.completed_at
         FROM tasks t
         LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
         WHERE t.user_id = ? AND t.status <> 'completed'
         ORDER BY t.due_date IS NULL ASC, t.due_date ASC, FIELD(t.priority, 'urgent', 'high', 'medium', 'low'), t.id ASC
         LIMIT 60`,
        [userId]
      ),
      query(
        `SELECT id, title, priority, status, due_date, created_at, updated_at, completed_at
         FROM tasks
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 12`,
        [userId]
      ),
      query('SELECT * FROM habits WHERE user_id = ? AND archived = 0 ORDER BY created_at DESC', [userId]),
      query(
        `SELECT l.habit_id, l.log_date
         FROM habit_logs l
         INNER JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id
         WHERE l.user_id = ? AND h.archived = 0`,
        [userId]
      ),
      query(
        `SELECT l.id, l.habit_id, h.name, l.log_date, l.created_at
         FROM habit_logs l
         INNER JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id
         WHERE l.user_id = ? AND l.log_date >= ?
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 10`,
        [userId, activitySince]
      ),
      query(
        `SELECT id, title, category, status, priority, deadline, completed_at, archived_at, created_at, updated_at
         FROM goals
         WHERE user_id = ? AND archived_at IS NULL
         ORDER BY updated_at DESC, id DESC
         LIMIT 40`,
        [userId]
      ),
      query(
        `SELECT id, name, category, status, priority, color, deadline, created_at, updated_at
         FROM projects
         WHERE user_id = ? AND status <> 'archived'
         ORDER BY updated_at DESC, id DESC
         LIMIT 40`,
        [userId]
      ),
      query(
        `SELECT e.id, e.title, e.exam_date, TIME_FORMAT(e.exam_time, '%H:%i') AS exam_time,
                e.priority, e.preparation, e.created_at, e.updated_at,
                s.name AS subject_name, s.color AS subject_color
         FROM exams e
         LEFT JOIN study_subjects s ON s.id = e.subject_id AND s.user_id = e.user_id
         WHERE e.user_id = ?
         ORDER BY e.exam_date >= ? DESC, e.exam_date ASC, e.id ASC
         LIMIT 30`,
        [userId, today]
      ),
      query(
        `SELECT id, title, category, starts_at, ends_at, created_at, updated_at
         FROM events
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 10`,
        [userId]
      ),
      getCalendarItems(userId, timeZone, today, throughDate),
      getHistoricalProgress(userId, timeZone, { days: 30 }),
    ]);

    const prefs = preferencesRows[0] || {};
    const weekStartsOn = Number(prefs.week_starts_on ?? 6);
    const defaultDuration = Number(prefs.pomodoro_focus_min || 25);
    const thisWeek = weekStart(today, weekStartsOn);

    // Build habits overview with missed/at-risk detection.
    const logsByHabit = new Map();
    const weekCounts = new Map();
    const todayDoneSet = new Set();
    for (const log of habitLogRows) {
      const id = String(log.habit_id);
      const logDate = String(log.log_date).slice(0, 10);
      if (!logsByHabit.has(id)) logsByHabit.set(id, []);
      logsByHabit.get(id).push(logDate);
      if (logDate >= thisWeek && logDate <= today) {
        weekCounts.set(id, (weekCounts.get(id) || 0) + 1);
      }
      if (logDate === today) todayDoneSet.add(id);
    }

    const visibleHabits = habitRows.filter((habit) => {
      if (habit.frequency === 'weekly') {
        return (weekCounts.get(String(habit.id)) || 0) < Number(habit.weekly_target) || todayDoneSet.has(String(habit.id));
      }
      return isHabitScheduled(habit, today);
    });

    const habitsToday = rankTodayHabits(
      visibleHabits.map((habit) => {
        const pub = publicHabit(habit, timeZone);
        const dates = logsByHabit.get(String(habit.id)) || [];
        const stats = calculateHabitStats(pub, dates, today, weekStartsOn);
        const missed = calculateHabitMissedInfo(pub, dates, today, weekStartsOn);
        const completedToday = todayDoneSet.has(String(habit.id));
        return {
          ...pub,
          stats,
          ...missed,
          at_risk: completedToday ? false : missed.at_risk,
          completed: completedToday,
          week_completed: weekCounts.get(String(habit.id)) || 0,
        };
      })
    );

    const habitsCompleted = habitsToday.filter((h) => h.completed).length;
    const habitsMissedCount = habitsToday.filter((h) => !h.completed && (h.missed_last_scheduled || h.at_risk)).length;
    const habitsOverview = {
      date: today,
      completed: habitsCompleted,
      total: habitsToday.length,
      missed_count: habitsMissedCount,
      completion_percentage: habitsToday.length ? Math.round((habitsCompleted / habitsToday.length) * 100) : 0,
      habits: habitsToday,
    };

    const activeTasks = activeTasksRows.map(publicTask);
    const recentTasks = recentTasksRows.map(publicTask);
    const overdueTasks = activeTasks.filter((t) => t.due_date && String(t.due_date).slice(0, 10) < today);
    const overdueGoals = goalRows.filter((g) => g.status === 'active' && g.deadline && String(g.deadline).slice(0, 10) < today);
    const overdueProjects = projectRows.filter(
      (p) => ['planning', 'active', 'on_hold'].includes(p.status) && p.deadline && String(p.deadline).slice(0, 10) < today
    );
    const upcomingExams = examRows.filter((e) => e.exam_date && String(e.exam_date).slice(0, 10) >= today);

    const importantToday = buildImportantToday({
      tasks: activeTasks,
      exams: upcomingExams,
      projects: projectRows,
      goals: goalRows,
      today,
      limit: 6,
    });

    const needsAttention = buildNeedsAttention({
      overdueTasks,
      habitsToday,
      overdueGoals,
      overdueProjects,
      upcomingExams,
      today,
      limit: 10,
    });

    const fixedTodayItems = calendarItems.filter((item) =>
      ['event', 'routine', 'exam'].includes(item.kind)
      && item.status !== 'cancelled'
      && item.status !== 'skipped'
      && item.occurrence_date === today
    );
    const availableSlots = getAvailableSlots(today, timeZone, fixedTodayItems);
    const plannerSuggestions = suggestTasks(activeTasks, availableSlots, defaultDuration, timeZone);

    const todaysFocus = buildTodaysFocus({
      importantToday,
      needsAttention,
      plannerSuggestions,
      limit: 5,
    });

    const recentActivity = buildRecentActivity({
      tasks: recentTasks,
      habitLogs: recentHabitLogsRows,
      goals: goalRows.slice(0, 10),
      projects: projectRows.slice(0, 10),
      events: eventRows,
      exams: examRows.slice(0, 6),
      limit: 10,
    });

    const upcoming = buildUpcoming({
      calendarItems,
      goals: goalRows,
      projects: projectRows,
      exams: upcomingExams,
      today,
      daysAhead: 30,
      limit: 8,
    });

    const counts = taskCountsRows[0] || {};
    res.json({
      date: today,
      timezone: timeZone,
      important_today: importantToday,
      needs_attention: needsAttention,
      todays_focus: todaysFocus,
      habits_overview: habitsOverview,
      recent_activity: recentActivity,
      upcoming,
      daily_progress: {
        ...history.today,
        tasks_today_total: Number(counts.today_total || 0),
        tasks_today_completed: Number(counts.today_completed || 0),
        tasks_today_remaining: Number(counts.today_remaining || 0),
        tasks_overdue: Number(counts.overdue || 0),
        daily_target_seconds: Number(prefs.daily_focus_target_min || 120) * 60,
        deltas: history.deltas,
      },
      overall_progress: {
        yesterday: history.yesterday,
        week: history.week,
        month: history.month,
        goals_active_count: history.today.goals_active_count,
        goals_avg_progress: history.today.goals_avg_progress,
        projects_active_count: history.today.projects_active_count,
        projects_avg_progress: history.today.projects_avg_progress,
      },
      counts: {
        tasks_total: Number(counts.total || 0),
        tasks_completed: Number(counts.completed || 0),
        tasks_remaining: Number(counts.remaining || 0),
        tasks_overdue: Number(counts.overdue || 0),
        habits_missed: habitsMissedCount,
        needs_attention: needsAttention.length,
      },
    });
  })
);

export default router;
