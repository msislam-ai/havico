import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CalendarDays,
  Check,
  Clock3,
  GraduationCap,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Target,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFocusTimer } from '../context/FocusTimerContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { Card } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Skeleton from '../components/ui/Skeleton';
import Section from '../components/ui/Section';
import { MetricStrip, Metric } from '../components/ui/MetricStrip';
import { ProgressBar } from '../components/ui/Progress';
import HintBanner from '../components/ui/HintBanner';
import { ConfirmDialog } from '../components/ui/Modal';
import StudyPlanModal from '../components/study/StudyPlanModal';
import StudyStartModal from '../components/study/StudyStartModal';
import StudySubjectModal from '../components/study/StudySubjectModal';
import StudyTopicModal from '../components/study/StudyTopicModal';
import { formatDate as displayDate, formatDateTime } from '../utils/dateTime';
import './Study.css';

function localDate(timeZone, offset = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const local = new Date(`${fields.year}-${fields.month}-${fields.day}T12:00:00Z`);
  local.setUTCDate(local.getUTCDate() + offset);
  return local.toISOString().slice(0, 10);
}

function formatDuration(seconds) {
  const minutes = Math.floor(Number(seconds || 0) / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours}h ${remainder}m` : `${remainder}m`;
}

function formatDate(value) {
  if (!value) return '';
  return displayDate(`${value}T12:00:00Z`, { timeZone: 'UTC' });
}

function formatSessionDate(value, timeZone) {
  return formatDateTime(value, { timeZone });
}

export default function Study() {
  const { profile } = useAuth();
  const { user } = profile;
  const toast = useToast();
  const navigate = useNavigate();
  const { timer, loading: timerLoading, refreshActive } = useFocusTimer();
  const [searchParams, setSearchParams] = useSearchParams();
  const [subjects, setSubjects] = useState(null);
  const [topics, setTopics] = useState([]);
  const [plans, setPlans] = useState([]);
  const [exams, setExams] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [subjectModal, setSubjectModal] = useState(false);
  const [editingSubject, setEditingSubject] = useState(null);
  const [topicModal, setTopicModal] = useState(false);
  const [editingTopic, setEditingTopic] = useState(null);
  const [planModal, setPlanModal] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [startModal, setStartModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingTopic, setDeletingTopic] = useState(null);
  const [deletingPlan, setDeletingPlan] = useState(null);

  const today = localDate(user.timezone);
  const activeSubjects = useMemo(() => subjects?.filter((subject) => !subject.archived) || [], [subjects]);
  const archivedSubjects = useMemo(() => subjects?.filter((subject) => subject.archived) || [], [subjects]);
  const selectedSubject = activeSubjects.find((subject) => subject.id === selectedSubjectId) || activeSubjects[0] || null;
  const topSubjects = analytics?.subjects.filter((subject) => subject.actual_seconds > 0).slice(0, 3) || [];

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const from = localDate(user.timezone, -14);
      const to = localDate(user.timezone, 30);
      const [subjectData, analyticsData, planData, sessionData, examData] = await Promise.all([
        api.get('/study/subjects?include_archived=true'),
        api.get('/study/analytics'),
        api.get(`/study/plans?from=${from}&to=${to}`),
        api.get('/study/sessions?limit=12'),
        api.get('/exams'),
      ]);
      setSubjects(subjectData.subjects);
      setSelectedSubjectId((current) => current && subjectData.subjects.some((subject) => subject.id === current && !subject.archived)
        ? current
        : subjectData.subjects.find((subject) => !subject.archived)?.id ?? null);
      setAnalytics(analyticsData);
      setPlans(planData.plans);
      setSessions(sessionData.sessions);
      setExams(examData.exams);
    } catch (loadError) {
      setError(loadError);
    } finally {
      setLoading(false);
    }
  }, [user.timezone]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let active = true;
    if (!selectedSubject) {
      setTopics([]);
      return () => { active = false; };
    }
    api.get(`/study/subjects/${selectedSubject.id}/topics`)
      .then(({ topics: result }) => { if (active) setTopics(result); })
      .catch((loadError) => { if (active) toast.error(loadError.message); });
    return () => { active = false; };
  }, [selectedSubject?.id, toast]);

  useEffect(() => {
    if (!subjects) return;
    const shouldStart = searchParams.get('start') === '1';
    const shouldAddSubject = searchParams.get('new') === 'subject';
    if (shouldStart) setStartModal(true);
    if (shouldAddSubject) setSubjectModal(true);
    if (shouldStart || shouldAddSubject) setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams, subjects]);

  useEffect(() => {
    const requestedId = searchParams.get('subject');
    if (!subjects || !requestedId) return;
    const subject = subjects.find((item) => String(item.id) === requestedId && !item.archived);
    if (!subject) return;
    setSelectedSubjectId(subject.id);
    setSearchParams((current) => {
      current.delete('subject');
      return current;
    }, { replace: true });
  }, [searchParams, setSearchParams, subjects]);

  const saveSubject = async (data) => {
    setSaving(true);
    try {
      if (editingSubject) {
        await api.patch(`/study/subjects/${editingSubject.id}`, data);
        toast.success('Subject updated.');
      } else {
        const { subject } = await api.post('/study/subjects', data);
        setSelectedSubjectId(subject.id);
        toast.success('Subject created.');
      }
      setSubjectModal(false);
      setEditingSubject(null);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const archiveSubject = async (subject) => {
    try {
      await api.patch(`/study/subjects/${subject.id}`, { archived: !subject.archived });
      toast.success(subject.archived ? 'Subject restored.' : 'Subject archived.');
      await load();
    } catch (actionError) {
      toast.error(actionError.message);
    }
  };

  const saveTopic = async (data) => {
    if (!selectedSubject) return;
    setSaving(true);
    try {
      if (editingTopic) {
        await api.patch(`/study/topics/${editingTopic.id}`, data);
        toast.success('Topic updated.');
      } else {
        await api.post(`/study/subjects/${selectedSubject.id}/topics`, data);
        toast.success('Topic added.');
      }
      setTopicModal(false);
      setEditingTopic(null);
      await load();
      const { topics: nextTopics } = await api.get(`/study/subjects/${selectedSubject.id}/topics`);
      setTopics(nextTopics);
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleTopic = async (topic) => {
    try {
      await api.patch(`/study/topics/${topic.id}`, { status: topic.status === 'done' ? 'in_progress' : 'done' });
      const { topics: nextTopics } = await api.get(`/study/subjects/${selectedSubject.id}/topics`);
      setTopics(nextTopics);
      await load();
    } catch (actionError) {
      toast.error(actionError.message);
    }
  };

  const deleteTopic = async () => {
    try {
      await api.delete(`/study/topics/${deletingTopic.id}`);
      toast.success('Topic deleted.');
      setDeletingTopic(null);
      const { topics: nextTopics } = await api.get(`/study/subjects/${selectedSubject.id}/topics`);
      setTopics(nextTopics);
      await load();
    } catch (actionError) {
      toast.error(actionError.message);
    }
  };

  const savePlan = async (data) => {
    setSaving(true);
    try {
      if (editingPlan) {
        await api.patch(`/study/plans/${editingPlan.id}`, data);
        toast.success('Study plan updated.');
      } else {
        await api.post('/study/plans', data);
        toast.success('Study block planned.');
      }
      setPlanModal(false);
      setEditingPlan(null);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const deletePlan = async () => {
    try {
      await api.delete(`/study/plans/${deletingPlan.id}`);
      toast.success('Planned block deleted.');
      setDeletingPlan(null);
      await load();
    } catch (actionError) {
      toast.error(actionError.message);
    }
  };

  const startSession = async (data) => {
    if (timerLoading) {
      toast.error('The current focus timer is still loading. Try again in a moment.');
      return;
    }
    if (timer) {
      toast.error('A focus timer is already active. Continue it before starting another study session.');
      return;
    }
    setSaving(true);
    try {
      await api.post('/focus-sessions', { mode: 'focus', ...data });
      await refreshActive();
      setStartModal(false);
      toast.success('Study session started.');
      navigate('/focus');
    } catch (startError) {
      toast.error(startError.message);
    } finally {
      setSaving(false);
    }
  };

  const beginAddTopic = () => {
    setEditingTopic(null);
    setTopicModal(true);
  };

  const beginAddPlan = () => {
    setEditingPlan(null);
    setPlanModal(true);
  };

  if (loading && !subjects) {
    return <div className="hv-study-loading" aria-busy="true"><Skeleton height={110} /><Skeleton height={220} /><Skeleton height={220} /></div>;
  }

  if (error && !subjects) {
    return <Card><EmptyState icon={AlertTriangle} title="Couldn't load Study Management" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} /></Card>;
  }

  return (
    <div className="hv-study-page">
      <div className="hv-page-head hv-study-page-head">
        <div>
          <h1 className="hv-display">Study Management</h1>
          <p>Organize subjects, track topic progress and make study time count.</p>
        </div>
        <div className="hv-study-page-head__actions">
          <Link to="/exams" className="hv-btn hv-btn--secondary">Exams</Link>
          <Button icon={CalendarDays} onClick={beginAddPlan} disabled={!activeSubjects.length}>Plan study</Button>
          <Button variant="primary" icon={Play} onClick={() => setStartModal(true)} disabled={!activeSubjects.length || timerLoading || !!timer}>
            {timer ? 'Timer active' : 'Start study'}
          </Button>
        </div>
      </div>

      <HintBanner
        id="study-intro"
        title="Study time counts toward focus"
        text="Timed study sessions run on the shared focus timer so your study minutes are already included in your daily focus total."
      />

      {error && <div className="hv-study-inline-error" role="alert">{error.message}<Button size="sm" onClick={load}>Retry</Button></div>}

      {analytics && (
        <MetricStrip label="Study overview">
          <Metric
            label="Today"
            value={formatDuration(analytics.today.actual_seconds)}
            sub={`of ${formatDuration(analytics.targets.daily_study_target_min * 60)} target`}
            tone="primary"
          />
          <Metric
            label="This week"
            value={formatDuration(analytics.week.actual_seconds)}
            sub={`of ${formatDuration(analytics.targets.weekly_study_target_min * 60)} target`}
          />
          <Metric
            label="Topics"
            value={`${analytics.topics.completed} / ${analytics.topics.total}`}
            sub={`${analytics.topics.average_progress}% average progress`}
          />
          <Metric
            label="This month"
            value={formatDuration(analytics.month.actual_seconds)}
            sub={`${analytics.month.completed_sessions} completed sessions`}
          />
        </MetricStrip>
      )}

      <Section
        title="Subjects"
        subtitle="Your study areas, targets and progress."
        ruled
        actions={<Button variant="secondary" icon={Plus} onClick={() => { setEditingSubject(null); setSubjectModal(true); }}>Add subject</Button>}
      >
        {activeSubjects.length ? (
          <div className="hv-study-subject-grid">
            {activeSubjects.map((subject) => {
              const stats = analytics?.subjects.find((item) => item.subject_id === subject.id);
              return (
                <article
                  key={subject.id}
                  className={`hv-study-subject ${selectedSubject?.id === subject.id ? 'is-selected' : ''}`}
                  style={{ '--study-accent': subject.color || 'var(--primary)' }}
                >
                  <button className="hv-study-subject__select" onClick={() => setSelectedSubjectId(subject.id)} aria-pressed={selectedSubject?.id === subject.id}>
                    <span className="hv-study-subject__dot" />
                    <span className="hv-study-subject__name">{subject.name}</span>
                  </button>
                  <div className="hv-study-subject__actions">
                    <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditingSubject(subject); setSubjectModal(true); }} aria-label={`Edit ${subject.name}`}>
                      <Pencil size={15} aria-hidden />
                    </Button>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => archiveSubject(subject)} aria-label={`Archive ${subject.name}`}>
                      <Archive size={15} aria-hidden />
                    </Button>
                  </div>
                  {subject.description && <p className="hv-study-subject__description">{subject.description}</p>}
                  <div className="hv-study-subject__metrics">
                    <span>{subject.completed_topics} / {subject.topic_count} topics complete</span>
                    <Badge>{subject.priority}</Badge>
                  </div>
                  <ProgressBar value={subject.average_progress} max={100} size="sm" label={`${subject.name} topic progress`} />
                  <div className="hv-study-subject__targets">
                    {subject.daily_target_min && <span>Today {formatDuration(stats?.daily_seconds)} / {formatDuration(subject.daily_target_min * 60)}</span>}
                    {subject.weekly_target_min && <span>Week {formatDuration(stats?.actual_seconds)} / {formatDuration(subject.weekly_target_min * 60)}</span>}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={GraduationCap}
            title="Start with a subject"
            text="Add a subject to organize topics, plan study blocks and track focused study time."
            action={<Button variant="primary" icon={Plus} onClick={() => { setEditingSubject(null); setSubjectModal(true); }}>Add your first subject</Button>}
          />
        )}
        {archivedSubjects.length > 0 && (
          <details className="hv-study-archived">
            <summary>Archived subjects ({archivedSubjects.length})</summary>
            <div>
              {archivedSubjects.map((subject) => (
                <span key={subject.id}>
                  {subject.name}
                  <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => archiveSubject(subject)}>Restore</Button>
                </span>
              ))}
            </div>
          </details>
        )}
      </Section>

      {selectedSubject && (
        <Section
          title={`${selectedSubject.name} topics`}
          subtitle="Track progress through the material you want to learn."
          ruled
          actions={<Button variant="secondary" icon={Plus} onClick={beginAddTopic}>Add topic</Button>}
        >
          {topics.length ? (
            <div className="hv-study-topic-list">
              {topics.map((topic) => (
                <div key={topic.id} className={`hv-study-topic ${topic.status === 'done' ? 'is-complete' : ''}`}>
                  <button className="hv-study-topic__check" onClick={() => toggleTopic(topic)} aria-label={topic.status === 'done' ? `Reopen ${topic.title}` : `Mark ${topic.title} complete`}>
                    {topic.status === 'done' && <Check size={14} aria-hidden />}
                  </button>
                  <div className="hv-study-topic__main">
                    <div className="hv-study-topic__title-row">
                      <strong>{topic.title}</strong>
                      <Badge tone={topic.status === 'done' ? 'success' : topic.status === 'in_progress' ? 'primary' : undefined}>
                        {topic.status === 'done' ? 'Completed' : topic.status === 'in_progress' ? 'In progress' : 'Not started'}
                      </Badge>
                      <Badge>{topic.priority}</Badge>
                    </div>
                    {topic.description && <p>{topic.description}</p>}
                    <div className="hv-study-topic__progress">
                      <ProgressBar value={topic.progress_percent} max={100} size="sm" tone={topic.status === 'done' ? 'success' : undefined} label={`${topic.title} progress`} />
                      <span>{topic.progress_percent}%</span>
                    </div>
                  </div>
                  <div className="hv-study-topic__actions">
                    <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditingTopic(topic); setTopicModal(true); }} aria-label={`Edit ${topic.title}`}>
                      <Pencil size={15} aria-hidden />
                    </Button>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => setDeletingTopic(topic)} aria-label={`Delete ${topic.title}`}>
                      <Trash2 size={15} aria-hidden />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={BookOpen}
              title="No topics yet"
              text={`Add topics to organize your ${selectedSubject.name} progress.`}
              action={<Button variant="primary" icon={Plus} onClick={beginAddTopic}>Add first topic</Button>}
            />
          )}
        </Section>
      )}

      {analytics && (
        <Section title="Weekly study" subtitle="Completed timer sessions compared with planned study blocks." ruled>
          <div className="hv-study-chart-panel">
            <div className="hv-study-chart" role="img" aria-label="Daily planned and completed study time for this week">
              {analytics.daily.map((day) => {
                const actual = Math.min(100, Math.round((day.actual_seconds / 14400) * 100));
                const planned = Math.min(100, Math.round((day.planned_min / 240) * 100));
                return (
                  <div className="hv-study-chart__day" key={day.date}>
                    <div className="hv-study-chart__bars" title={`${formatDuration(day.actual_seconds)} actual; ${day.planned_min}m planned`}>
                      <span className="is-planned" style={{ height: `${planned}%` }} />
                      <span className="is-actual" style={{ height: `${actual}%` }} />
                    </div>
                    <span>{new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day.date}T12:00:00Z`))}</span>
                  </div>
                );
              })}
            </div>
            <div className="hv-study-chart__legend"><span><i className="is-actual" /> Actual</span><span><i className="is-planned" /> Planned</span></div>
            <div className="hv-study-compare">
              <span>Planned this week <strong>{formatDuration(analytics.daily.reduce((sum, day) => sum + day.planned_min, 0) * 60)}</strong></span>
              <span>Completed this week <strong>{formatDuration(analytics.week.actual_seconds)}</strong></span>
              <span>Study days <strong>{analytics.daily.filter((day) => day.actual_seconds > 0).length} / 7</strong></span>
            </div>
            <div className="hv-study-most">
              <strong>Most studied this week</strong>
              {topSubjects.length ? (
                topSubjects.map((subject) => (
                  <span key={subject.subject_id}><i style={{ backgroundColor: subject.color || 'var(--primary)' }} />{subject.name}<b>{formatDuration(subject.actual_seconds)}</b></span>
                ))
              ) : <span className="hv-muted">Completed study sessions will appear here.</span>}
            </div>
          </div>
        </Section>
      )}

      <div className="hv-study-lower-grid">
        <Section
          title="Planned study blocks"
          subtitle="Plans are separate from recorded focus time."
          ruled
          actions={<Button variant="secondary" size="sm" icon={Plus} onClick={beginAddPlan} disabled={!activeSubjects.length}>Add plan</Button>}
        >
          {plans.length ? (
            <div className="hv-study-plan-list">
              {plans.map((plan) => (
                <div className="hv-study-plan" key={plan.id}>
                  <div className="hv-study-plan__date"><strong>{formatDate(plan.planned_date)}</strong><span>{plan.planned_min} min</span></div>
                  <div className="hv-study-plan__details">
                    <strong>{plan.topic_title || plan.subject_name}</strong>
                    <span>
                      {plan.subject_name}
                      {plan.exam_title ? ` · ${plan.exam_title}` : ''}
                      {plan.notes ? ` · ${plan.notes}` : ''}
                    </span>
                  </div>
                  <Badge tone={plan.status === 'done' ? 'success' : plan.status === 'skipped' ? 'warning' : undefined}>{plan.status}</Badge>
                  <div className="hv-study-plan__actions">
                    <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditingPlan(plan); setPlanModal(true); }} aria-label="Edit planned block"><Pencil size={14} aria-hidden /></Button>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => setDeletingPlan(plan)} aria-label="Delete planned block"><Trash2 size={14} aria-hidden /></Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={CalendarDays} title="No planned blocks" text="Plan a study block to compare your intentions with completed focus sessions." action={<Button variant="primary" icon={Plus} onClick={beginAddPlan} disabled={!activeSubjects.length}>Plan study</Button>} />
          )}
        </Section>

        <Section
          title="Recent sessions"
          subtitle="Actual study time comes from your Focus Timer."
          ruled
          actions={<Link to="/focus" className="hv-study-text-link">Open focus timer →</Link>}
        >
          {sessions.length ? (
            <div className="hv-study-session-list">
              {sessions.map((session) => (
                <div className="hv-study-session" key={session.id}>
                  <span className="hv-study-session__dot" style={{ backgroundColor: session.subject_color || 'var(--primary)' }} />
                  <div>
                    <strong>{session.topic_title || session.subject_name}</strong>
                    <span>{session.subject_name} · {formatSessionDate(session.started_at, user.timezone)}</span>
                    {session.study_notes && <small>{session.study_notes}</small>}
                  </div>
                  <span>{formatDuration(session.actual_seconds)}</span>
                  <Badge tone={session.status === 'completed' ? 'success' : 'warning'}>{session.status === 'completed' ? 'Complete' : 'Cancelled'}</Badge>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Clock3} title="No study sessions recorded" text="Start a focus session from a subject to track actual study time." action={<Button variant="primary" icon={Play} onClick={() => setStartModal(true)} disabled={!activeSubjects.length}>Start a session</Button>} />
          )}
        </Section>
      </div>

      {!activeSubjects.length && (
        <div className="hv-study-settings-note">
          <Target size={16} aria-hidden />
          <span>Adjust your overall daily and weekly study targets in <Link to="/settings">Settings</Link>.</span>
        </div>
      )}

      <StudySubjectModal open={subjectModal} onClose={() => { setSubjectModal(false); setEditingSubject(null); }} subject={editingSubject} onSave={saveSubject} saving={saving} />
      {selectedSubject && (
        <StudyTopicModal open={topicModal} onClose={() => { setTopicModal(false); setEditingTopic(null); }} topic={editingTopic} onSave={saveTopic} saving={saving} />
      )}
      <StudyPlanModal open={planModal} onClose={() => { setPlanModal(false); setEditingPlan(null); }} plan={editingPlan} subjects={activeSubjects} exams={exams} date={today} onSave={savePlan} saving={saving} />
      <StudyStartModal open={startModal} onClose={() => setStartModal(false)} subjects={activeSubjects} initialSubjectId={selectedSubject?.id} onStart={startSession} starting={saving} />
      <ConfirmDialog
        open={!!deletingTopic}
        title="Delete topic?"
        message={deletingTopic ? `Delete "${deletingTopic.title}"? This removes the topic from study lists; historical focus time remains recorded without a topic label.` : ''}
        confirmLabel="Delete topic"
        danger
        onCancel={() => setDeletingTopic(null)}
        onConfirm={deleteTopic}
      />
      <ConfirmDialog
        open={!!deletingPlan}
        title="Delete planned block?"
        message="This removes the planned block. Completed Focus Timer sessions are kept separately."
        confirmLabel="Delete plan"
        danger
        onCancel={() => setDeletingPlan(null)}
        onConfirm={deletePlan}
      />
    </div>
  );
}
