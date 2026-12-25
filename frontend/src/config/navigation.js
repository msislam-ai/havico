import {
  BarChart3,
  Briefcase,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  Flame,
  FolderKanban,
  GraduationCap,
  LayoutDashboard,
  NotebookPen,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  Timer,
  Trophy,
  User,
  Wallet,
} from 'lucide-react';

// Grouped 5-section sidebar architecture. Every existing route URL is preserved.
export const NAV_SECTIONS = [
  {
    id: 'home',
    label: null,
    items: [
      { to: '/dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard, enabled: true },
      { to: '/assistant', label: 'Havico AI', shortLabel: 'AI', icon: Sparkles, enabled: true },
    ],
  },
  {
    id: 'work',
    label: 'Focus & Work',
    items: [
      { to: '/tasks', label: 'Tasks', shortLabel: 'Tasks', icon: FolderKanban, enabled: true },
      { to: '/focus', label: 'Focus Timer', shortLabel: 'Focus', icon: Timer, enabled: true },
      { to: '/planner', label: 'Smart Planner', shortLabel: 'Planner', icon: CalendarClock, enabled: true },
      { to: '/projects', label: 'Projects', shortLabel: 'Projects', icon: Briefcase, enabled: true },
    ],
  },
  {
    id: 'time',
    label: 'Time & Learning',
    items: [
      { to: '/calendar', label: 'Calendar', shortLabel: 'Calendar', icon: CalendarDays, enabled: true },
      { to: '/study', label: 'Study', shortLabel: 'Study', icon: GraduationCap, enabled: true },
      { to: '/exams', label: 'Exams', shortLabel: 'Exams', icon: ClipboardList, enabled: true },
      { to: '/notes', label: 'Notes', shortLabel: 'Notes', icon: NotebookPen, enabled: true },
    ],
  },
  {
    id: 'life',
    label: 'Life & Balance',
    items: [
      { to: '/habits', label: 'Habits', shortLabel: 'Habits', icon: Flame, enabled: true },
      { to: '/goals', label: 'Goals', shortLabel: 'Goals', icon: Target, enabled: true },
      { to: '/finance', label: 'Finance', shortLabel: 'Finance', icon: Wallet, enabled: true },
      { to: '/recovery', label: 'Recovery', shortLabel: 'Recovery', icon: ShieldCheck, enabled: true },
    ],
  },
  {
    id: 'reflect',
    label: 'Reflect',
    items: [
      { to: '/productivity', label: 'Analytics', shortLabel: 'Analytics', icon: BarChart3, enabled: true },
      { to: '/achievements', label: 'Achievements', shortLabel: 'Awards', icon: Trophy, enabled: true },
      { to: '/daily-review', label: 'Daily Review', shortLabel: 'Review', icon: ClipboardCheck, enabled: true },
    ],
  },
];

// Flat export preserved for existing consumers.
export const NAV_ITEMS = NAV_SECTIONS.flatMap((section) => section.items);

// Primary 4 destinations shown alongside "More" in the 5-slot mobile bottom bar.
export const MOBILE_PRIMARY_PATHS = ['/dashboard', '/tasks', '/focus', '/habits'];

export const MOBILE_PRIMARY_ITEMS = MOBILE_PRIMARY_PATHS.map((path) =>
  NAV_ITEMS.find((item) => item.to === path)
).filter(Boolean);

export const ACCOUNT_ITEMS = [
  { to: '/profile', label: 'Profile', icon: User, enabled: true },
  { to: '/settings', label: 'Settings', icon: Settings, enabled: true },
];

export const PAGE_TITLES = {
  '/dashboard': 'Dashboard',
  '/assistant': 'Havico AI',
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
  '/achievements': 'Achievements',
  '/profile': 'Profile',
  '/settings': 'Settings',
};

const SECTION_BY_PATH = Object.fromEntries(
  NAV_SECTIONS.flatMap((section) =>
    section.items.map((item) => [item.to, section.label || null])
  )
);

/** Resolves topbar title, optional section label, and breadcrumb parent for nested detail routes. */
export function resolvePageMeta(pathname = '') {
  if (pathname.startsWith('/projects/')) {
    return {
      title: 'Project workspace',
      section: 'Focus & Work',
      parent: { to: '/projects', label: 'Projects' },
    };
  }
  if (pathname.startsWith('/goals/')) {
    return {
      title: 'Goal details',
      section: 'Life & Balance',
      parent: { to: '/goals', label: 'Goals' },
    };
  }
  if (pathname.startsWith('/exams/')) {
    return {
      title: 'Exam details',
      section: 'Time & Learning',
      parent: { to: '/exams', label: 'Exams' },
    };
  }
  if (pathname === '/notifications') {
    return { title: PAGE_TITLES['/notifications'], section: 'Account', parent: null };
  }
  if (pathname === '/profile' || pathname === '/settings') {
    return { title: PAGE_TITLES[pathname], section: 'Account', parent: null };
  }
  return {
    title: PAGE_TITLES[pathname] || 'Havico',
    section: SECTION_BY_PATH[pathname] || null,
    parent: null,
  };
}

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
