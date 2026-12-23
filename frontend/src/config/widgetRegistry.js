import { lazy } from 'react';
import DailyProgressWidget from '../components/dashboard/DailyProgressWidget';
import TaskWidget from '../components/tasks/TaskWidget';
import PlannerWidget from '../components/tasks/PlannerWidget';
import CalendarWidget from '../components/calendar/CalendarWidget';
import NotesWidget from '../components/notes/NotesWidget';

const FocusWidget = lazy(() => import('../components/focus/FocusWidget'));
const HabitsWidget = lazy(() => import('../components/habits/HabitsWidget'));
const RecoveryWidget = lazy(() => import('../components/recovery/RecoveryWidget'));
const FinanceWidget = lazy(() => import('../components/finance/FinanceWidget'));
const ProjectsWidget = lazy(() => import('../components/projects/ProjectsWidget'));
const GoalsWidget = lazy(() => import('../components/goals/GoalsWidget'));
const StudyWidget = lazy(() => import('../components/study/StudyWidget'));
const ExamsWidget = lazy(() => import('../components/study/ExamsWidget'));

export const WIDGET_REGISTRY = {
  daily_progress: { label: 'Daily progress', module: 'Overview', zone: 'top', Component: DailyProgressWidget },
  today_schedule: { label: "Today's schedule", module: 'Schedule', zone: 'rail', Component: CalendarWidget },
  today_tasks: { label: "Today's tasks", module: 'Tasks & Projects', zone: 'main', Component: TaskWidget },
  smart_planner: { label: 'Smart daily planner', module: 'Planner', zone: 'main', Component: PlannerWidget },
  focus_time: { label: 'Focus time', module: 'Focus Timer', zone: 'rail', Component: FocusWidget },
  habits: { label: 'Habit completion', module: 'Habits', zone: 'rail', Component: HabitsWidget },
  recovery: { label: 'Personal recovery', module: 'Recovery tracker', zone: 'rail', Component: RecoveryWidget },
  study: { label: 'Study progress', module: 'Study Management', zone: 'main', Component: StudyWidget },
  goals: { label: 'Active goals', module: 'Goals', zone: 'main', Component: GoalsWidget },
  exams: { label: 'Upcoming exams', module: 'Study & Exams', zone: 'rail', Component: ExamsWidget },
  events: { label: 'Upcoming events', module: 'Events', zone: 'rail', Component: CalendarWidget, props: { mode: 'events' } },
  projects: { label: 'Project progress', module: 'Tasks & Projects', zone: 'main', Component: ProjectsWidget },
  notes: { label: 'Recent notes', module: 'Notes', zone: 'main', Component: NotesWidget },
  finance: { label: 'Financial overview', module: 'Finance', zone: 'main', Component: FinanceWidget },
  reminders: { label: 'Important reminders', module: 'Calendar', zone: 'rail', Component: CalendarWidget, props: { mode: 'reminders' } },
};

export const WIDGETS = Object.fromEntries(
  Object.entries(WIDGET_REGISTRY).map(([key, { label, module }]) => [key, { label, module }])
);
