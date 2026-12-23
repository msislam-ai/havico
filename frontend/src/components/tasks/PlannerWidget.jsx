import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CalendarClock } from 'lucide-react';
import { api, subscribeDataChange } from '../../services/api';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';

export default function PlannerWidget() {
  const [planner, setPlanner] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setPlanner(await api.get('/planner'));
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => {
    load();
    return subscribeDataChange(['/tasks', '/habits', '/events', '/schedules', '/exams'], load);
  }, [load]);

  return (
    <Section
      ruled
      title="Smart daily planner"
      subtitle={
        planner
          ? `${planner.available_slots.length} open slot${planner.available_slots.length === 1 ? '' : 's'} · ${planner.suggestions.length} suggestion${planner.suggestions.length === 1 ? '' : 's'}`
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
          action={<Button variant="primary" size="sm" onClick={load}>Try again</Button>}
        />
      ) : !planner ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={28} />
          <Skeleton height={28} />
        </div>
      ) : (
        <>
          {planner.suggestions.length > 0 ? (
            <ListRows>
              {planner.suggestions.slice(0, 3).map((suggestion) => (
                <ListRow
                  key={suggestion.task_id}
                  compact
                  title={suggestion.title}
                  meta={<Badge tone="accent">{suggestion.start_time}–{suggestion.end_time}</Badge>}
                />
              ))}
            </ListRows>
          ) : (
            <p className="hv-w-meta">No unscheduled task fits the time currently open today.</p>
          )}
          <div className="hv-w-footer">
            <span className="hv-w-meta">{planner.scheduled_items.length} scheduled items</span>
            <Link to="/planner" className="hv-w-link">
              Review plan <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        </>
      )}
    </Section>
  );
}
