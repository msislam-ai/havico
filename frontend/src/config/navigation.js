import {
  Target,
  CalendarDays,
  CalendarClock,
  Briefcase,
  Flame,
  FolderKanban,
  GraduationCap,
  ClipboardList,
  LayoutDashboard,
  NotebookPen,
  ShieldCheck,
  Timer,
  Wallet,
  BarChart3,
  ClipboardCheck,
  Settings,
  User,
} from 'lucide-react';

// `enabled: false` modules are listed but not clickable until their phase ships.
export const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, enabled: true },
  { to: '/focus', label: 'Focus Timer', icon: Timer, enabled: true },
  { to: '/tasks', label: 'Tasks', icon: FolderKanban, enabled: true },
  { to: '/planner', label: 'Smart Planner', icon: CalendarClock, enabled: true },
  { to: '/productivity', label: 'Analytics', icon: BarChart3, enabled: true },
  { to: '/projects', label: 'Projects', icon: Briefcase, enabled: true },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, enabled: true },
  { to: '/study', label: 'Study', icon: GraduationCap, enabled: true },
  { to: '/exams', label: 'Exams', icon: ClipboardList, enabled: true },
  { to: '/notes', label: 'Notes', icon: NotebookPen, enabled: true },
  { to: '/habits', label: 'Habits', icon: Flame, enabled: true },
  { to: '/recovery', label: 'Recovery', icon: ShieldCheck, enabled: true },
  { to: '/goals', label: 'Goals', icon: Target, enabled: true },
  { to: '/finance', label: 'Finance', icon: Wallet, enabled: true },
  { to: '/daily-review', label: 'Daily Review', icon: ClipboardCheck, enabled: true },
];

export const ACCOUNT_ITEMS = [
  { to: '/profile', label: 'Profile', icon: User, enabled: true },
  { to: '/settings', label: 'Settings', icon: Settings, enabled: true },
];

export const PAGE_TITLES = {
  '/dashboard': 'Dashboard',
  '/focus': 'Focus Timer',
  '/tasks': 'Tasks',
  '/planner': 'Smart Daily Planner',
  '/productivity': 'Productivity Analytics',
  '/projects': 'Projects',
  '/goals': 'Goals',
  '/habits': 'Habits',
  '/recovery': 'Personal Recovery',
  '/calendar': 'Calendar',
  '/finance': 'Personal Finance',
  '/daily-review': 'Daily Review',
  '/study': 'Study Management',
  '/exams': 'Exam Planner',
  '/exams/:id': 'Exam Details',
  '/notes': 'Notes & Knowledge',
  '/notifications': 'Notification Center',
  '/profile': 'Profile',
  '/settings': 'Settings',
};

export const CATEGORIES = [
  { value: 'personal', label: 'Personal User', hint: 'Tasks, habits and daily focus' },
  { value: 'student', label: 'Student', hint: 'Study, exams and schedules' },
  { value: 'freelancer', label: 'Freelancer', hint: 'Projects, income and deadlines' },
  { value: 'developer', label: 'Programmer', hint: 'Projects, focus and practice' },
  { value: 'project_manager', label: 'Project Manager', hint: 'Projects, tasks and deadlines' },
  { value: 'business', label: 'Business owner', hint: 'Finance, projects and goals' },
  { value: 'event_manager', label: 'Event manager', hint: 'Events, reminders and tasks' },
  { value: 'general', label: 'General life management', hint: 'A balanced mix of everything' },
];

export const ONBOARDING_CATEGORIES = CATEGORIES.filter(({ value }) =>
  ['student', 'freelancer', 'developer', 'project_manager', 'personal'].includes(value)
);

export { WIDGETS } from './widgetRegistry';

export const CURRENCIES = ['BDT', 'USD', 'EUR', 'GBP', 'INR', 'AED', 'SAR', 'CAD', 'AUD', 'JPY'];
