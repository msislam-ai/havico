import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import { ProgressBar } from '../ui/Progress';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import { notifyRewards } from '../../utils/rewardToast';

export default function RecoveryWidget() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/recovery/dashboard');
      if (requestId !== requestIdRef.current) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(['/recovery', '/users/me'], () => load({ silent: true }));
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const checkIn = async (challenge) => {
    setBusyId(challenge.id);
    try {
      const res = await api.post(`/recovery/${challenge.id}/check-ins`, {});
      notifyRewards(toast, res?.rewards, 'Progress recorded.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Section
      ruled
      title="Personal recovery"
      subtitle={data ? `${data.active_count} active · ${data.longest_current_streak}-day streak` : undefined}
      actions={
        <Link to="/recovery" className="hv-w-link">
          Manage
        </Link>
      }
    >
      {error ? (
        <EmptyState
          compact
          icon={AlertTriangle}
          title="Couldn't load challenges"
          text={error.message}
          action={<Button variant="primary" size="sm" onClick={() => load()}>Try again</Button>}
        />
      ) : !data ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={8} />
          <Skeleton height={30} />
        </div>
      ) : (
        <>
          {data.active_count > 0 && (
            <div className="hv-w-progress-block">
              <div className="hv-w-progress-label">
                <span>Overall progress</span>
                <strong>{data.overall_progress}%</strong>
              </div>
              <ProgressBar value={data.overall_progress} tone="success" label="Overall challenge progress" />
            </div>
          )}

          {data.active_challenges.length ? (
            <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {data.active_challenges.slice(0, 3).map((challenge) => (
                <ListRow
                  key={challenge.id}
                  as="li"
                  compact
                  title={
                    <Link to={`/recovery?challenge=${challenge.id}`} className="hv-w-row-link">
                      {challenge.name}
                    </Link>
                  }
                  sub={
                    <>
                      <span>{challenge.days_completed} of {challenge.days_completed + challenge.days_remaining} days</span>
                      <span>· {challenge.current_streak}-day streak</span>
                    </>
                  }
                  actions={
                    challenge.status === 'active' ? (
                      <Button
                        size="sm"
                        variant={challenge.checked_in_today ? 'secondary' : 'primary'}
                        icon={Check}
                        iconOnly
                        disabled={busyId === challenge.id || challenge.checked_in_today}
                        onClick={() => checkIn(challenge)}
                        aria-label={
                          challenge.checked_in_today
                            ? `Today's progress is recorded for ${challenge.name}`
                            : `Record today's progress for ${challenge.name}`
                        }
                        title={challenge.checked_in_today ? 'Progress recorded today' : "Record today's progress"}
                      />
                    ) : null
                  }
                />
              ))}
            </ListRows>
          ) : (
            <EmptyState
              compact
              icon={ShieldCheck}
              title="No active challenges"
              text="Start a recovery challenge whenever you're ready."
            />
          )}

          <div className="hv-w-footer">
            <span />
            <Link to="/recovery" className="hv-w-link">
              View all challenges <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        </>
      )}
    </Section>
  );
}
