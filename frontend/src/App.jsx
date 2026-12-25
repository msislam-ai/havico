import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { GuestRoute, ProtectedRoute } from './components/RouteGuards';
import AppLayout from './layouts/AppLayout';
import Skeleton from './components/ui/Skeleton';
import Login from './pages/auth/Login';
import Register from './pages/auth/Register';
import ForgotPassword from './pages/auth/ForgotPassword';
import Onboarding from './pages/Onboarding';
import Dashboard from './pages/Dashboard';
import Tasks from './pages/Tasks';
import Profile from './pages/Profile';
import Settings from './pages/Settings';
import Assistant from './pages/Assistant';

const Focus = lazy(() => import('./pages/Focus'));
const Habits = lazy(() => import('./pages/Habits'));
const Calendar = lazy(() => import('./pages/Calendar'));
const Recovery = lazy(() => import('./pages/Recovery'));
const Finance = lazy(() => import('./pages/Finance'));
const Projects = lazy(() => import('./pages/Projects'));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail'));
const Goals = lazy(() => import('./pages/Goals'));
const GoalDetail = lazy(() => import('./pages/GoalDetail'));
const Study = lazy(() => import('./pages/Study'));
const Exams = lazy(() => import('./pages/Exams'));
const ExamDetail = lazy(() => import('./pages/ExamDetail'));
const Notes = lazy(() => import('./pages/Notes'));
const Notifications = lazy(() => import('./pages/Notifications'));
const SmartPlanner = lazy(() => import('./pages/SmartPlanner'));
const Productivity = lazy(() => import('./pages/Productivity'));
const DailyReview = lazy(() => import('./pages/DailyReview'));
const Achievements = lazy(() => import('./pages/Achievements'));

export default function App() {
  return (
    <Routes>
      <Route element={<GuestRoute />}>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
      </Route>

      <Route element={<ProtectedRoute allowUnonboarded />}>
        <Route path="/onboarding" element={<Onboarding />} />
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/assistant" element={<Assistant />} />
          <Route
            path="/focus"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={320} /></div>}>
                <Focus />
              </Suspense>
            }
          />
          <Route path="/tasks" element={<Tasks />} />
          <Route
            path="/planner"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <SmartPlanner />
              </Suspense>
            }
          />
          <Route
            path="/productivity"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Productivity />
              </Suspense>
            }
          />
          <Route
            path="/achievements"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Achievements />
              </Suspense>
            }
          />
          <Route
            path="/daily-review"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <DailyReview />
              </Suspense>
            }
          />
          <Route
            path="/projects"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Projects />
              </Suspense>
            }
          />
          <Route
            path="/projects/:id"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <ProjectDetail />
              </Suspense>
            }
          />
          <Route
            path="/goals"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Goals />
              </Suspense>
            }
          />
          <Route
            path="/goals/:id"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <GoalDetail />
              </Suspense>
            }
          />
          <Route
            path="/study"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Study />
              </Suspense>
            }
          />
          <Route
            path="/exams"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Exams />
              </Suspense>
            }
          />
          <Route
            path="/exams/:id"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <ExamDetail />
              </Suspense>
            }
          />
          <Route
            path="/notes"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Notes />
              </Suspense>
            }
          />
          <Route
            path="/notifications"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Notifications />
              </Suspense>
            }
          />
          <Route
            path="/habits"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={320} /></div>}>
                <Habits />
              </Suspense>
            }
          />
          <Route
            path="/calendar"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Calendar />
              </Suspense>
            }
          />
          <Route
            path="/recovery"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Recovery />
              </Suspense>
            }
          />
          <Route
            path="/finance"
            element={
              <Suspense fallback={<div aria-busy="true"><Skeleton height={420} /></div>}>
                <Finance />
              </Suspense>
            }
          />
          <Route path="/events" element={<Navigate to="/calendar" replace />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
