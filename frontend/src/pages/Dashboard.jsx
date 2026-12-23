import { Suspense, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDown, ArrowUp, Hourglass, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { WIDGET_REGISTRY } from '../config/widgetRegistry';
import { formatDate } from '../utils/dateTime';
import { MetricStrip } from '../components/ui/MetricStrip';
import Button from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import EmptyState from '../components/ui/EmptyState';
import HintBanner from '../components/ui/HintBanner';
import Section from '../components/ui/Section';
import Skeleton from '../components/ui/Skeleton';
import Badge from '../components/ui/Badge';
import './Dashboard.css';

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

function renderWidget(entry) {
  const widget = WIDGET_REGISTRY[entry.widget_key];
  const Component = widget?.Component;
  if (Component) {
    return (
      <Suspense
        key={entry.widget_key}
        fallback={
          <div className="hv-w-skeleton" aria-busy="true">
            <Skeleton width="35%" height={14} />
            <Skeleton height={52} />
            <Skeleton width="75%" height={12} />
          </div>
        }
      >
        <Component {...widget.props} />
      </Suspense>
    );
  }
  return (
    <Section
      key={entry.widget_key}
      title={widget?.label || entry.widget_key}
      actions={<Badge>Unavailable</Badge>}
    >
      <EmptyState
        compact
        icon={Hourglass}
        title="Nothing to show yet"
        text={`This widget will fill in once ${widget?.module || 'its module'} is enabled.`}
      />
    </Section>
  );
}

export default function Dashboard() {
  const { profile } = useAuth();
  const toast = useToast();
  const { user } = profile;
  const [widgets, setWidgets] = useState(null);
  const [error, setError] = useState(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [savingWidgets, setSavingWidgets] = useState(false);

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

  const persistWidgets = async (next) => {
    const previous = widgets;
    const normalised = next.map((w, position) => ({ ...w, position }));
    setWidgets(normalised);
    setSavingWidgets(true);
    try {
      const res = await api.put('/users/me/widgets', {
        widgets: normalised.map(({ widget_key, visible, position }) => ({ widget_key, visible, position })),
      });
      setWidgets(res.widgets);
    } catch (err) {
      setWidgets(previous);
      toast.error(err.message);
    } finally {
      setSavingWidgets(false);
    }
  };

  const toggleWidget = (key) => {
    persistWidgets(widgets.map((w) => (w.widget_key === key ? { ...w, visible: !w.visible } : w)));
  };

  const moveWidget = (index, dir) => {
    const next = [...widgets];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    persistWidgets(next);
  };

  const today = formatDate(new Date(), { dateStyle: 'full', timeZone: user.timezone });
  const firstName = (user.full_name || '').split(' ')[0];
  const visible = widgets?.filter((w) => w.visible) ?? [];

  const topWidgets = visible.filter((w) => WIDGET_REGISTRY[w.widget_key]?.zone === 'top');
  const bodyWidgets = visible.filter((w) => WIDGET_REGISTRY[w.widget_key]?.zone !== 'top');
  const mainWidgets = bodyWidgets.filter((w) => WIDGET_REGISTRY[w.widget_key]?.zone !== 'rail');
  const railWidgets = bodyWidgets.filter((w) => WIDGET_REGISTRY[w.widget_key]?.zone === 'rail');
  const hasTwoColumns = mainWidgets.length > 0 && railWidgets.length > 0;

  return (
    <div className="hv-dash">
      <header className="hv-dash__head">
        <div>
          <h1 className="hv-display hv-dash__greeting">
            {greeting(user.timezone)}
            {firstName ? `, ${firstName}` : ''}
          </h1>
          <p className="hv-dash__date">{today}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={SlidersHorizontal}
          onClick={() => setCustomizeOpen(true)}
          disabled={!widgets}
        >
          Customize
        </Button>
      </header>

      <HintBanner
        id="dashboard:customize"
        text="Show, hide, or reorder any widget using Customize — your layout saves automatically."
      />

      {error ? (
        <EmptyState
          icon={AlertTriangle}
          title="Couldn't load your dashboard"
          text={error.message}
          action={<Button variant="primary" onClick={load}>Try again</Button>}
        />
      ) : !widgets ? (
        <div className="hv-dash" aria-busy="true">
          <MetricStrip label="Loading daily summary">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="hv-metric">
                <Skeleton width="45%" height={11} />
                <Skeleton width="60%" height={24} style={{ marginTop: 6 }} />
              </div>
            ))}
          </MetricStrip>
          <div className="hv-dash__grid">
            <div className="hv-dash__col">
              <Skeleton height={180} />
              <Skeleton height={140} />
            </div>
            <div className="hv-dash__col">
              <Skeleton height={180} />
              <Skeleton height={140} />
            </div>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={SlidersHorizontal}
          title="Your dashboard is empty"
          text="You've hidden every widget. Turn back on the ones that matter most to your day."
          action={
            <Button variant="primary" icon={SlidersHorizontal} onClick={() => setCustomizeOpen(true)}>
              Customize dashboard
            </Button>
          }
        />
      ) : (
        <>
          {topWidgets.map(renderWidget)}

          {bodyWidgets.length > 0 && (
            <div className={`hv-dash__grid ${hasTwoColumns ? '' : 'hv-dash__grid--single'}`}>
              {mainWidgets.length > 0 && (
                <div className="hv-dash__col">{mainWidgets.map(renderWidget)}</div>
              )}
              {railWidgets.length > 0 && (
                <div className="hv-dash__col">{railWidgets.map(renderWidget)}</div>
              )}
            </div>
          )}
        </>
      )}

      <Drawer
        open={customizeOpen}
        title="Customize dashboard"
        description="Toggle visibility or reorder sections. Changes save instantly."
        onClose={() => setCustomizeOpen(false)}
        footer={
          <Link to="/settings#dashboard" className="hv-w-link" onClick={() => setCustomizeOpen(false)}>
            Open full settings
          </Link>
        }
      >
        {widgets && (
          <div className="hv-customize-list">
            {widgets.map((w, i) => {
              const meta = WIDGET_REGISTRY[w.widget_key];
              if (!meta) return null;
              return (
                <div key={w.widget_key} className="hv-customize-row">
                  <div className="hv-customize-row__main">
                    <strong>{meta.label}</strong>
                    <span>{meta.module}</span>
                  </div>
                  <div className="hv-customize-row__actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={ArrowUp}
                      iconOnly
                      disabled={savingWidgets || i === 0}
                      onClick={() => moveWidget(i, -1)}
                      aria-label={`Move ${meta.label} up`}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={ArrowDown}
                      iconOnly
                      disabled={savingWidgets || i === widgets.length - 1}
                      onClick={() => moveWidget(i, 1)}
                      aria-label={`Move ${meta.label} down`}
                    />
                    <label className="hv-switch">
                      <input
                        type="checkbox"
                        checked={w.visible}
                        disabled={savingWidgets}
                        onChange={() => toggleWidget(w.widget_key)}
                        aria-label={`Show ${meta.label}`}
                      />
                      <span />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Drawer>
    </div>
  );
}
