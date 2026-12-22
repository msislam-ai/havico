import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CalendarClock } from 'lucide-react';
import { api } from '../../services/api';
import { Card, CardBody, CardHeader } from '../ui/Card';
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
  }, [load]);

  return (
    <Card className="hv-widget">
      <CardHeader>
        <h3 className="hv-widget__title">Smart daily planner</h3>
        <Link to="/planner" aria-label="Open Smart Daily Planner"><CalendarClock size={17} aria-hidden /></Link>
      </CardHeader>
      <CardBody>
        {error ? (
          <EmptyState icon={AlertTriangle} title="Couldn't load suggestions" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
        ) : !planner ? (
          <div aria-busy="true"><Skeleton height={18} /><Skeleton height={12} style={{ marginTop: 12 }} /></div>
        ) : (
          <>
            <p className="hv-muted">{planner.available_slots.length} open time slot{planner.available_slots.length === 1 ? '' : 's'} · {planner.suggestions.length} task suggestion{planner.suggestions.length === 1 ? '' : 's'}</p>
            {planner.suggestions.slice(0, 2).map((suggestion) => (
              <div key={suggestion.task_id} className="hv-task-widget__deadline">
                <span>{suggestion.title}</span>
                <Badge>{suggestion.start_time}–{suggestion.end_time}</Badge>
              </div>
            ))}
            {!planner.suggestions.length && <p className="hv-muted">No task fits the time currently available.</p>}
            <div className="hv-task-widget__footer">
              <span className="hv-muted">{planner.scheduled_items.length} scheduled items</span>
              <Link to="/planner">Review plan <ArrowRight size={14} aria-hidden /></Link>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
