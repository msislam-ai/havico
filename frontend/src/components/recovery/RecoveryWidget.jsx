import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import '../../pages/Recovery.css';

export default function RecoveryWidget() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get('/recovery/dashboard'));
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const checkIn = async (challenge) => {
    setBusyId(challenge.id);
    try {
      await api.post(`/recovery/${challenge.id}/check-ins`, {});
      toast.success('Progress recorded.');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="hv-widget hv-recovery-widget">
      <CardHeader>
        <h3 className="hv-widget__title"><ShieldCheck size={17} aria-hidden /> Personal recovery</h3>
        <Link to="/recovery" className="hv-recovery-widget__manage">Manage</Link>
      </CardHeader>
      <CardBody>
        {error ? (
          <EmptyState icon={AlertTriangle} title="Couldn't load challenges" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
        ) : !data ? (
          <div aria-busy="true"><Skeleton height={18} /><Skeleton height={12} style={{ marginTop: 12 }} /></div>
        ) : (
          <>
            <div className="hv-recovery-widget__summary">
              <strong>{data.active_count}</strong>
              <span>active challenges</span>
              <div className="hv-task-progress" role="progressbar" aria-label="Overall challenge progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={data.overall_progress}>
                <span style={{ width: `${data.overall_progress}%` }} />
              </div>
              <small>{data.overall_progress}% overall progress · {data.longest_current_streak}-day current streak</small>
            </div>
            {data.active_challenges.length ? (
              <ul className="hv-recovery-widget__list">
                {data.active_challenges.slice(0, 3).map((challenge) => (
                  <li key={challenge.id}>
                    <div className="hv-recovery-widget__challenge">
                      <Link to={`/recovery?challenge=${challenge.id}`}>{challenge.name}</Link>
                      <small>
                        {challenge.days_completed} of {challenge.days_completed + challenge.days_remaining} days · {challenge.current_streak}-day streak
                        {challenge.next_milestone ? ` · Next: ${challenge.next_milestone.label}` : ''}
                      </small>
                    </div>
                    {challenge.status === 'active' && (
                      <Button
                        size="sm"
                        icon={Check}
                        iconOnly
                        disabled={busyId === challenge.id || challenge.checked_in_today}
                        onClick={() => checkIn(challenge)}
                        aria-label={challenge.checked_in_today ? `Today's progress is recorded for ${challenge.name}` : `Record today's progress for ${challenge.name}`}
                        title={challenge.checked_in_today ? 'Progress recorded today' : "Record today's progress"}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hv-recovery-widget__empty">No active challenges right now. You can start one whenever you're ready.</p>
            )}
            <div className="hv-recovery-widget__footer">
              <Link to="/recovery">View all challenges <ArrowRight size={14} aria-hidden /></Link>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
