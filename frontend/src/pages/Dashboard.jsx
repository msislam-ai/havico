import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Briefcase,
  CalendarPlus,
  CheckSquare,
  FilePlus2,
  Flame,
  Hourglass,
  Plus,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../services/api';
import { WIDGET_REGISTRY } from '../config/widgetRegistry';
import { localToday } from '../utils/calendar';
import { formatDate } from '../utils/dateTime';
import { MetricStrip } from '../components/ui/MetricStrip';
import Button from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import Dropdown from '../components/ui/Dropdown';
import EmptyState from '../components/ui/EmptyState';
import HintBanner from '../components/ui/HintBanner';
import Section from '../components/ui/Section';
import Skeleton from '../components/ui/Skeleton';
import Badge from '../components/ui/Badge';
import TaskFormModal from '../components/tasks/TaskFormModal';
import HabitFormModal from '../components/habits/HabitFormModal';
import GoalFormModal from '../components/goals/GoalFormModal';
import ProjectFormModal from '../components/projects/ProjectFormModal';
import EventFormModal, { initialEventValues } from '../components/calendar/EventFormModal';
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

function renderWidget(entry, userId) {
  const widget = WIDGET_REGISTRY[entry.widget_key];
  const Component = widget?.Component;
  const widgetKey = `${userId}:${entry.widget_key}`;
  if (Component) {
    return (
      <Suspense
        key={widgetKey}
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
      key={widgetKey}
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
  const navigate = useNavigate();
  const { user } = profile;
  const userId = user.id;
  const [widgets, setWidgets] = useState(null);
  const [error, setError] = useState(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [savingWidgets, setSavingWidgets] = useState(false);
  const [quickKind, setQuickKind] = useState(null);
  const [quickSaving, setQuickSaving] = useState(false);
  const [eventInitial, setEventInitial] = useState(null);
  const [eventConflicts, setEventConflicts] = useState([]);
  const requestIdRef = useRef(0);
  const skipNextSelfSyncRef = useRef(false);

  const openQuick = (kind) => {
    if (kind === 'event') {
      setEventConflicts([]);
      setEventInitial(initialEventValues(localToday(user.timezone)));
    }
    setQuickKind(kind);
  };

  const quickCreate = async (kind, payload) => {
    setQuickSaving(true);
    try {
      const endpoints = {
        task: ['/tasks', 'Task created.'],
        habit: ['/habits', 'Habit created.'],
        goal: ['/goals', 'Goal created.'],
        project: ['/projects', 'Project created.'],
        event: ['/events', 'Event created.'],
      };
      const [endpoint, message] = endpoints[kind];
      await api.post(endpoint, payload);
      setQuickKind(null);
      setEventConflicts([]);
      toast.success(message);
    } catch (err) {
      if (kind === 'event' && err.code === 'CONFLICT' && err.conflicts?.length) {
        setEventConflicts(err.conflicts);
      } else {
        toast.error(err.message);
      }
    } finally {
      setQuickSaving(false);
    }
  };

  const quickCreateNote = async () => {
    setQuickSaving(true);
    try {
      const { note } = await api.post('/notes', { title: 'Untitled', content: '' });
      navigate(`/notes?note=${note.id}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setQuickSaving(false);
    }
  };

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const res = await api.get('/users/me/widgets');
      if (requestId !== requestIdRef.current) return;
      setWidgets(res.widgets);
      setError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err);
    }
  }, []);

  useEffect(() => {
    setWidgets(null);
    setError(null);
    load();
  }, [userId, load]);

  useEffect(() => {
    const stopData = subscribeDataChange(['/users/me/widgets'], () => {
      if (skipNextSelfSyncRef.current) {
        skipNextSelfSyncRef.current = false;
        return;
      }
      load({ silent: true });
    });
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const persistWidgets = async (next) => {
    const previous = widgets;
    const normalised = next.map((w, position) => ({ ...w, position }));
    setWidgets(normalised);
    setSavingWidgets(true);
    skipNextSelfSyncRef.current = true;
    try {
      const res = await api.put('/users/me/widgets', {
        widgets: normalised.map(({ widget_key, visible, position }) => ({ widget_key, visible, position })),
      });
      setWidgets(res.widgets);
    } catch (err) {
      skipNextSelfSyncRef.current = false;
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
        <div className="hv-dash__head-actions">
          <Dropdown
            menuClassName="hv-quick-menu"
            trigger={({ open, toggle, menuId }) => (
              <Button
                variant="primary"
                size="sm"
                icon={Plus}
                aria-expanded={open}
                aria-controls={menuId}
                loading={quickSaving && !quickKind}
                onClick={toggle}
              >
                Quick add
              </Button>
            )}
          >
            {(close) => (
              <>
                <button type="button" role="menuitem" className="hv-quick-menu__item" onClick={() => { close(); openQuick('task'); }}>
                  <CheckSquare size={15} aria-hidden /> New task
                </button>
                <button type="button" role="menuitem" className="hv-quick-menu__item" onClick={() => { close(); openQuick('habit'); }}>
                  <Flame size={15} aria-hidden /> New habit
                </button>
                <button type="button" role="menuitem" className="hv-quick-menu__item" onClick={() => { close(); openQuick('event'); }}>
                  <CalendarPlus size={15} aria-hidden /> New event
                </button>
                <button type="button" role="menuitem" className="hv-quick-menu__item" onClick={() => { close(); openQuick('goal'); }}>
                  <Target size={15} aria-hidden /> New goal
                </button>
                <button type="button" role="menuitem" className="hv-quick-menu__item" onClick={() => { close(); openQuick('project'); }}>
                  <Briefcase size={15} aria-hidden /> New project
                </button>
                <button type="button" role="menuitem" className="hv-quick-menu__item" onClick={() => { close(); quickCreateNote(); }}>
                  <FilePlus2 size={15} aria-hidden /> New note
                </button>
              </>
            )}
          </Dropdown>
          <Button
            variant="secondary"
            size="sm"
            icon={SlidersHorizontal}
            onClick={() => setCustomizeOpen(true)}
            disabled={!widgets}
          >
            Customize
          </Button>
        </div>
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
          {topWidgets.map((entry) => renderWidget(entry, userId))}

          {bodyWidgets.length > 0 && (
            <div className={`hv-dash__grid ${hasTwoColumns ? '' : 'hv-dash__grid--single'}`}>
              {mainWidgets.length > 0 && (
                <div className="hv-dash__col">{mainWidgets.map((entry) => renderWidget(entry, userId))}</div>
              )}
              {railWidgets.length > 0 && (
                <div className="hv-dash__col">{railWidgets.map((entry) => renderWidget(entry, userId))}</div>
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

      <TaskFormModal
        open={quickKind === 'task'}
        onClose={() => setQuickKind(null)}
        onSave={(data) => quickCreate('task', data)}
        saving={quickSaving}
        timeZone={user.timezone}
      />
      <HabitFormModal
        open={quickKind === 'habit'}
        onClose={() => setQuickKind(null)}
        onSave={(data) => quickCreate('habit', data)}
        saving={quickSaving}
      />
      <GoalFormModal
        open={quickKind === 'goal'}
        onClose={() => setQuickKind(null)}
        onSave={(data) => quickCreate('goal', data)}
        saving={quickSaving}
      />
      <ProjectFormModal
        open={quickKind === 'project'}
        onClose={() => setQuickKind(null)}
        onSave={(data) => quickCreate('project', data)}
        saving={quickSaving}
      />
      <EventFormModal
        open={quickKind === 'event'}
        initialValues={eventInitial}
        saving={quickSaving}
        conflicts={eventConflicts}
        timeZone={user.timezone}
        onClearConflicts={() => setEventConflicts([])}
        onClose={() => { setQuickKind(null); setEventConflicts([]); }}
        onSave={(data) => quickCreate('event', data)}
      />
    </div>
  );
}
