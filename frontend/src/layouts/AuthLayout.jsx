import { CalendarDays, CheckCircle2, Flame, Wallet } from 'lucide-react';
import Logo from '../components/Logo';

const PILLARS = [
  { icon: CheckCircle2, label: 'Tasks, projects, and focused work sessions' },
  { icon: Flame, label: 'Daily habits, goals, and recovery streaks' },
  { icon: CalendarDays, label: 'Calendar schedules, study logs, and exams' },
  { icon: Wallet, label: 'Personal finance, budgets, and savings goals' },
];

export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="hv-auth">
      <aside className="hv-auth__aside" aria-label="About Havico">
        <div className="hv-auth__brand">
          <Logo size={34} />
          <span>Havico</span>
        </div>

        <div className="hv-auth__pitch">
          <h2 className="hv-display">Build better habits. Manage money. Live smarter.</h2>
          <p>One calm personal workspace for your days, routines, learning, and finances.</p>
          <ul className="hv-auth__pillars">
            {PILLARS.map(({ icon: Icon, label }) => (
              <li key={label}>
                <Icon size={16} aria-hidden />
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>

        <small className="hv-auth__copy">© {new Date().getFullYear()} Havico</small>
      </aside>

      <main className="hv-auth__main">
        <div className="hv-auth__card">
          <div className="hv-auth__mobile-brand">
            <Logo size={30} />
            <span>Havico</span>
          </div>
          <div className="hv-auth__heading">
            <h1 className="hv-display">{title}</h1>
            {subtitle && <p className="hv-muted">{subtitle}</p>}
          </div>
          {children}
          {footer && <p className="hv-auth__footer hv-muted">{footer}</p>}
        </div>
      </main>
    </div>
  );
}
