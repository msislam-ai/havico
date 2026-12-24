import { useCallback, useEffect, useRef, useState } from 'react';
import { Award, Flame, History, RefreshCw, ShieldCheck, Sparkles, Target, Trophy } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../services/api';
import { formatDateTime } from '../utils/dateTime';
import { useAuth } from '../context/AuthContext';
import Section from '../components/ui/Section';
import { Metric, MetricStrip } from '../components/ui/MetricStrip';
import { ProgressBar } from '../components/ui/Progress';
import { ListRow, ListRows } from '../components/ui/ListRow';
import SegmentedTabs from '../components/ui/SegmentedTabs';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Skeleton from '../components/ui/Skeleton';

const CATEGORY_LABELS = {
  habits: 'Habits',
  tasks_goals: 'Tasks & Goals',
  consistency: 'Consistency',
  recovery: 'Recovery',
};

const TIER_TONES = {
  bronze: undefined,
  silver: 'primary',
  gold: 'warning',
  platinum: 'success',
};

const SOURCE_LABELS = {
  task: 'Task',
  habit: 'Habit',
  habit_all_done: 'All habits',
  habit_comeback: 'Comeback',
  daily_plan: 'Daily plan',
  goal: 'Goal',
  goal_milestone: 'Milestone',
  project: 'Project',
  focus: 'Focus',
  recovery_checkin: 'Recovery',
  recovery_complete: 'Recovery complete',
  achievement: 'Achievement',
};

export default function Achievements() {
  const { profile } = useAuth();
  const timeZone = profile?.user?.timezone;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('all');
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const next = await api.get('/rewards/overview');
      if (requestId !== requestIdRef.current) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err);
    } finally {
      if (requestId === requestIdRef.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(
      ['/rewards', '/tasks', '/habits', '/goals', '/projects', '/focus-sessions', '/recovery', '/users/me'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  if (loading && !data) {
    return (
      <>
        <div className="hv-page-head">
          <div>
            <h1 className="hv-display">Achievements</h1>
            <p>Your level, earned milestones, and comeback progress.</p>
          </div>
        </div>
        <div aria-busy="true">
          <Skeleton height={110} />
          <Skeleton height={260} style={{ marginTop: 16 }} />
        </div>
      </>
    );
  }

  if (error && !data) {
    return (
      <>
        <div className="hv-page-head">
          <div>
            <h1 className="hv-display">Achievements</h1>
            <p>Your level, earned milestones, and comeback progress.</p>
          </div>
        </div>
        <EmptyState
          icon={Trophy}
          title="Couldn't load achievements"
          text={error.message}
          action={<Button variant="primary" size="sm" onClick={() => load()}>Try again</Button>}
        />
      </>
    );
  }

  const rewardProfile = data?.profile;
  const summary = data?.summary;
  const allAchievements = data?.achievements || [];
  const unlockedList = data?.unlocked_achievements || [];
  const upcomingList = data?.upcoming_milestones || [];
  const recoveryList = allAchievements.filter((item) => item.category === 'recovery');
  const historyList = data?.recent_xp_events || [];

  const tabs = [
    { value: 'all', label: 'All', count: summary?.total_count ?? 0, icon: Trophy },
    { value: 'unlocked', label: 'Unlocked', count: summary?.unlocked_count ?? 0, icon: Award },
    { value: 'upcoming', label: 'Upcoming', count: Math.max(0, (summary?.total_count ?? 0) - (summary?.unlocked_count ?? 0)), icon: Target },
    { value: 'recovery', label: 'Recovery', count: recoveryList.filter((a) => a.unlocked).length, icon: RefreshCw },
    { value: 'history', label: 'XP History', count: historyList.length, icon: History },
  ];

  const renderAchievementRows = (items, emptyTitle, emptyText) => {
    if (!items.length) {
      return <EmptyState compact icon={Sparkles} title={emptyTitle} text={emptyText} />;
    }
    return (
      <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((item) => (
          <ListRow
            key={item.key}
            as="li"
            done={false}
            control={
              <span
                aria-hidden
                className="hv-muted"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  color: item.unlocked ? 'var(--accent, currentColor)' : undefined,
                }}
              >
                {item.category === 'recovery' ? <ShieldCheck size={16} /> : item.unlocked ? <Trophy size={16} /> : <Target size={16} />}
              </span>
            }
            title={
              <span>
                {item.title}{' '}
                <span className="hv-muted" style={{ fontWeight: 400 }}>
                  · {CATEGORY_LABELS[item.category] || item.category}
                </span>
              </span>
            }
            sub={
              <>
                <div>{item.description}</div>
                <div style={{ marginTop: 6, maxWidth: 280 }}>
                  <ProgressBar
                    value={item.progress_percent}
                    size="sm"
                    tone={item.unlocked ? 'success' : undefined}
                    label={`${item.title} progress`}
                  />
                </div>
                <div className="hv-w-meta" style={{ marginTop: 4 }}>
                  {item.unlocked && item.unlocked_at
                    ? `Unlocked ${formatDateTime(item.unlocked_at, { timeZone })}`
                    : `${item.progress_current} / ${item.target} (${item.progress_percent}%)`}
                </div>
              </>
            }
            meta={
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                <Badge tone={item.unlocked ? TIER_TONES[item.tier] || 'success' : undefined}>
                  {item.unlocked ? item.tier : 'Locked'}
                </Badge>
                <span className="hv-w-meta">+{item.xp_reward} XP</span>
              </div>
            }
          />
        ))}
      </ListRows>
    );
  };

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Achievements</h1>
          <p>Earned XP, levels, recovery comebacks, and personal milestones — kept permanently.</p>
        </div>
      </div>

      <MetricStrip label="Reward overview">
        <Metric
          label="Current level"
          value={rewardProfile ? `Level ${rewardProfile.level}` : '—'}
          sub={
            rewardProfile ? (
              <>
                {rewardProfile.total_xp} total XP · {rewardProfile.xp_to_next} XP to Level {rewardProfile.level + 1}
                <div className="hv-daily-metric__bar">
                  <ProgressBar
                    value={rewardProfile.progress_percent}
                    size="sm"
                    label="Progress to next level"
                  />
                </div>
              </>
            ) : null
          }
        />
        <Metric
          label="Achievements"
          value={summary ? `${summary.unlocked_count} / ${summary.total_count}` : '—'}
          tone={summary?.unlocked_count > 0 ? 'success' : undefined}
          sub={summary ? `${summary.completion_percent}% unlocked` : null}
        />
        <Metric
          label="Comebacks"
          value={rewardProfile?.recovery?.comebacks_count ?? 0}
          sub={`${rewardProfile?.recovery?.rebuilt_streaks_count ?? 0} streaks rebuilt`}
        />
        <Metric
          label="Best habit streak"
          value={`${summary?.best_habit_streak ?? 0}d`}
          sub={`${rewardProfile?.daily_plans_completed_count ?? 0} daily plans finished`}
        />
      </MetricStrip>

      <div style={{ marginTop: 16 }}>
        <SegmentedTabs
          tabs={tabs}
          value={tab}
          onChange={setTab}
          label="Achievement views"
        />
      </div>

      <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {tab === 'all' && (
          <>
            {upcomingList.length > 0 && (
              <Section
                ruled
                title="Upcoming milestones"
                subtitle="Closest achievements to unlock next."
              >
                {renderAchievementRows(
                  upcomingList.slice(0, 4),
                  'All milestones unlocked',
                  'You have earned every current achievement.'
                )}
              </Section>
            )}
            <Section
              ruled
              title="All achievements"
              subtitle="XP and unlocked achievements are never removed when streaks reset or records are deleted."
            >
              {renderAchievementRows(
                allAchievements,
                'No achievements yet',
                'Complete a task, habit, or recovery check-in to start unlocking milestones.'
              )}
            </Section>
          </>
        )}

        {tab === 'unlocked' && (
          <Section
            ruled
            title="Unlocked collection"
            subtitle="Permanent record of every milestone you have reached."
          >
            {renderAchievementRows(
              unlockedList,
              'No achievements unlocked yet',
              'Complete your first task, habit, or recovery check-in to unlock your first badge.'
            )}
          </Section>
        )}

        {tab === 'upcoming' && (
          <Section
            ruled
            title="Upcoming milestones"
            subtitle="Ordered by how close you are to unlocking each reward."
          >
            {renderAchievementRows(
              allAchievements
                .filter((a) => !a.unlocked)
                .sort((a, b) => b.progress_percent - a.progress_percent || a.xp_reward - b.xp_reward),
              'Everything unlocked',
              'You have unlocked every available milestone.'
            )}
          </Section>
        )}

        {tab === 'recovery' && (
          <Section
            ruled
            title="Recovery & comebacks"
            subtitle="Returning after a miss earns comeback XP. Streaks reset gently — earned XP and achievements stay forever."
          >
            {renderAchievementRows(
              recoveryList,
              'No recovery milestones yet',
              'Return to a missed habit or log a recovery challenge check-in to progress here.'
            )}
          </Section>
        )}

        {tab === 'history' && (
          <Section
            ruled
            title="XP history"
            subtitle="Recent permanent reward events recorded by the server."
          >
            {historyList.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {historyList.map((event) => (
                  <ListRow
                    key={event.id}
                    as="li"
                    compact
                    title={event.title_snapshot || event.reason}
                    sub={
                      <>
                        {event.reason} ·{' '}
                        {event.created_at ? formatDateTime(event.created_at, { timeZone }) : event.award_date}
                      </>
                    }
                    meta={
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Badge>{SOURCE_LABELS[event.source_type] || event.source_type}</Badge>
                        <strong style={{ whiteSpace: 'nowrap' }}>+{event.xp_amount} XP</strong>
                      </div>
                    }
                  />
                ))}
              </ListRows>
            ) : (
              <EmptyState
                compact
                icon={Flame}
                title="No XP earned yet"
                text="Complete a habit, task, goal, project, focus session, or recovery check-in to start building XP."
              />
            )}
          </Section>
        )}
      </div>
    </>
  );
}
