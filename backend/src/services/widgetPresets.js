// Dashboard widgets and which ones each primary category shows first.
// The category only changes defaults; every widget stays available to every user.
export const WIDGET_KEYS = [
  'daily_progress',
  'today_schedule',
  'smart_planner',
  'today_tasks',
  'focus_time',
  'habits',
  'recovery',
  'study',
  'goals',
  'exams',
  'events',
  'projects',
  'notes',
  'finance',
  'reminders',
];

const PRESETS = {
  student: ['daily_progress', 'focus_time', 'study', 'today_schedule', 'smart_planner', 'exams', 'today_tasks', 'habits', 'goals', 'notes'],
  developer: ['daily_progress', 'focus_time', 'projects', 'today_tasks', 'smart_planner', 'habits', 'notes', 'goals'],
  project_manager: ['daily_progress', 'projects', 'today_tasks', 'smart_planner', 'today_schedule', 'focus_time', 'goals', 'reminders'],
  freelancer: ['daily_progress', 'projects', 'finance', 'today_tasks', 'smart_planner', 'focus_time', 'events'],
  business: ['finance', 'projects', 'events', 'today_tasks', 'smart_planner', 'goals', 'reminders'],
  event_manager: ['events', 'today_tasks', 'reminders', 'projects', 'notes', 'today_schedule', 'smart_planner'],
  personal: ['daily_progress', 'today_tasks', 'smart_planner', 'habits', 'goals', 'focus_time', 'today_schedule', 'finance'],
  general: ['daily_progress', 'today_tasks', 'smart_planner', 'habits', 'goals', 'focus_time', 'today_schedule', 'finance'],
};

/** Visible widgets first (in preset order), hidden ones after. */
export function defaultWidgetRows(category) {
  const visible = PRESETS[category] || PRESETS.general;
  const hidden = WIDGET_KEYS.filter((k) => !visible.includes(k));
  return [...visible.map((k) => ({ k, v: 1 })), ...hidden.map((k) => ({ k, v: 0 }))].map((w, position) => ({
    widget_key: w.k,
    position,
    visible: w.v,
  }));
}
