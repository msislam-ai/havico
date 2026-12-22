import Logo from '../components/Logo';

export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="hv-auth">
      <aside className="hv-auth__aside">
        <div className="hv-auth__brand">
          <Logo size={34} /> Havico
        </div>
        <div className="hv-auth__pitch">
          <h2>Build Better Habits. Manage Money. Live Smarter.</h2>
          <p>One intelligent workspace for your tasks, focus, study, habits, goals and finances.</p>
        </div>
        <small style={{ opacity: 0.7 }}>© {new Date().getFullYear()} Havico</small>
      </aside>
      <main className="hv-auth__main">
        <div className="hv-auth__card">
          <div>
            <h1>{title}</h1>
            {subtitle && <p className="hv-muted" style={{ marginTop: 6 }}>{subtitle}</p>}
          </div>
          {children}
          {footer && <p className="hv-muted" style={{ textAlign: 'center' }}>{footer}</p>}
        </div>
      </main>
    </div>
  );
}
