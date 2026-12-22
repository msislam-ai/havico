import { Suspense } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Hourglass, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { WIDGET_REGISTRY } from '../config/widgetRegistry';
import { formatDate } from '../utils/dateTime';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Skeleton from '../components/ui/Skeleton';
import Badge from '../components/ui/Badge';
function greeting(timeZone) {
  let hour;
  try {
    hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(new Date()));
  } catch {
    hour = new Date().getHours();
  }
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function Dashboard() {
  const { profile } = useAuth();
  const { user } = profile;
  const [widgets, setWidgets] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setWidgets((await api.get('/users/me/widgets')).widgets);
    } catch (err) {
      setError(err);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const today = formatDate(new Date(), { dateStyle: 'full', timeZone: user.timezone });
  const firstName = (user.full_name || '').split(' ')[0];
  const visible = widgets?.filter((w) => w.visible) ?? [];

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1>
            {greeting(user.timezone)}
            {firstName ? `, ${firstName}` : ''}
          </h1>
          <p>{today}</p>
        </div>
        <Link to="/settings#dashboard" className="hv-btn hv-btn--secondary">
          <SlidersHorizontal size={16} aria-hidden /> Customize dashboard
        </Link>
      </div>

      {error ? (
        <Card>
          <EmptyState
            icon={AlertTriangle}
            title="Couldn't load your dashboard"
            text={error.message}
            action={<Button variant="primary" onClick={load}>Try again</Button>}
          />
        </Card>
      ) : !widgets ? (
        <div className="hv-grid" aria-busy="true">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Card key={i}>
              <CardBody>
                <Skeleton width="40%" height={16} />
                <Skeleton height={12} style={{ marginTop: 14 }} />
                <Skeleton width="70%" height={12} style={{ marginTop: 8 }} />
              </CardBody>
            </Card>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <Card>
          <EmptyState
            icon={SlidersHorizontal}
            title="Your dashboard is empty"
            text="You've hidden every widget. Turn some back on in Settings."
            action={<Link to="/settings#dashboard" className="hv-btn hv-btn--primary">Open settings</Link>}
          />
        </Card>
      ) : (
        <div className="hv-grid">
          {visible.map((w) => {
            const widget = WIDGET_REGISTRY[w.widget_key];
            const Component = widget?.Component;
            if (Component) {
              return (
                <Suspense key={w.widget_key} fallback={<Card className="hv-widget"><CardBody><Skeleton height={120} /></CardBody></Card>}>
                  <Component {...widget.props} />
                </Suspense>
              );
            }
            return (
              <Card key={w.widget_key} className="hv-widget">
                <CardHeader>
                  <h3 className="hv-widget__title">{widget?.label || w.widget_key}</h3>
                  <Badge>Coming soon</Badge>
                </CardHeader>
                <CardBody>
                  <EmptyState icon={Hourglass} title="Nothing to show yet" text={`This widget will fill in once the ${widget?.module || 'related'} module is available.`} />
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
