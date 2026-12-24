import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CalendarClock } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';

export default function PlannerWidget() {
  const [planner, setPlanner] = useState(null);
  const [error, setError] = useState(null);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/planner');
      if (requestId !== requestIdRef.current) return;
      setPlanner(next);
      setError(null);
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(loadError);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(
      ['/tasks', '/habits', '/goals', '/projects', '/events', '/schedules', '/exams', '/planner', '/dashboard', '/users/me/preferences', '/users/me'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const topFocus = planner?.top_focus;
  const workload = planner?.workload;

  return (
    <Section
      ruled
      title="Smart daily planner"
      subtitle={
        planner
          ? `${planner.available_slots.length} open slot${planner.available_slots.length === 1 ? '' : 's'} · ${planner.suggestions.length} suggestion${planner.suggestions.length === 1 ? '' : 's'}${workload?.is_overloaded ? ' · Full day' : ''}`
          : undefined
      }
      actions={
        <Link to="/planner" className="hv-w-link" aria-label="Open Smart Daily Planner">
          <CalendarClock size={15} aria-hidden /> Open
        </Link>
      }
    >
      {error ? (
        <EmptyState
          compact
          icon={AlertTriangle}
          title="Couldn't load suggestions"
          text={error.message}
          action={<Button variant="primary" size="sm" onClick={() => load()}>Try again</Button>}
        />
      ) : !planner ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={28} />
          <Skeleton height={28} />
        </div>
      ) : (
        <>
          {topFocus && (
            <ListRows>
              <ListRow
                compact
                title={topFocus.title}
                sub={topFocus.reason}
                meta={
                  topFocus.start_time
                    ? <Badge tone="accent">{topFocus.start_time}–{topFocus.end_time}</Badge>
                    : <Badge tone="warning">Start here</Badge>
                }
              />
            </ListRows>
          )}
          {planner.suggestions.length > 0 ? (
            <ListRows>
              {planner.suggestions
                .filter((s) => !(topFocus?.kind === 'task' && topFocus.id === s.task_id))
                .slice(0, topFocus ? 2 : 3)
                .map((suggestion) => (
                  <ListRow
                    key={suggestion.task_id}
                    compact
                    title={suggestion.title}
                    sub={suggestion.reason}
                    meta={<Badge tone="accent">{suggestion.start_time}–{suggestion.end_time}</Badge>}
                  />
                ))}
            </ListRows>
          ) : !topFocus ? (
            <p className="hv-w-meta">No unscheduled task fits the time currently open today.</p>
          ) : null}
          <div className="hv-w-footer">
            <span className="hv-w-meta">
              {planner.scheduled_items.length} scheduled · {planner.habits_today?.filter((h) => !h.completed).length || 0} habits left
            </span>
            <Link to="/planner" className="hv-w-link">
              Review plan <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        </>
      )}
    </Section>
  );
}
