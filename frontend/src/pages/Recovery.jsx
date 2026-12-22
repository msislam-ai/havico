import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  Check,
  CircleHelp,
  Flame,
  Heart,
  LockKeyhole,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { formatTaskDate } from '../utils/taskDates';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/Modal';
import RecoveryFormModal from '../components/recovery/RecoveryFormModal';
import './Recovery.css';

const statusLabels = {
  active: 'In progress',
  paused: 'Paused',
  completed: 'Completed',
  archived: 'Archived',
  reset: 'Restarted',
};

function StatusBadge({ status }) {
  const variant = status === 'completed' ? 'success' : status === 'paused' ? 'primary' : undefined;
  return <Badge tone={variant}>{statusLabels[status] || status}</Badge>;
}

function Metric({ label, value, suffix }) {
  return (
    <div className="hv-recovery-metric">
      <strong>{value}<small>{suffix}</small></strong>
      <span>{label}</span>
    </div>
  );
}

export default function Recovery() {
  const { profile } = useAuth();
  const toast = useToast();
  const { user } = profile;
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedId = searchParams.get('challenge');
  const [challenges, setChallenges] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [editingNote, setEditingNote] = useState(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [milestoneDay, setMilestoneDay] = useState('');
  const [milestoneLabel, setMilestoneLabel] = useState('');
  const [milestoneSaving, setMilestoneSaving] = useState(false);
  const [confirmation, setConfirmation] = useState(null);

  const loadChallenges = useCallback(async () => {
    setError(null);
    try {
      const result = await api.get('/recovery?include_archived=true');
      setChallenges(result.challenges);
      return result.challenges;
    } catch (err) {
      setError(err);
      return null;
    }
  }, []);

  const loadDetail = useCallback(async (id) => {
    if (!id) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    setDetailError(null);
    try {
      const result = await api.get(`/recovery/${id}`);
      setDetail(result);
    } catch (err) {
      setDetail(null);
      setDetailError(err);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadChallenges();
  }, [loadChallenges]);

  useEffect(() => {
    if (!challenges?.length || selectedId) return;
    const preferred = challenges.find((item) => item.id === requestedId);
    const firstActive = challenges.find((item) => ['active', 'paused'].includes(item.status));
    setSelectedId(preferred?.id || firstActive?.id || challenges[0].id);
  }, [challenges, requestedId, selectedId]);

  useEffect(() => {
    if (selectedId) {
      setSearchParams({ challenge: selectedId }, { replace: true });
      loadDetail(selectedId);
    }
  }, [selectedId, refreshKey, setSearchParams, loadDetail]);

  useEffect(() => {
    setNoteBody('');
    setEditingNote(null);
    setMilestoneDay('');
    setMilestoneLabel('');
    setConfirmation(null);
  }, [selectedId]);

  const refresh = async (focusId = selectedId) => {
    const list = await loadChallenges();
    const nextId = list?.some((item) => item.id === focusId)
      ? focusId
      : list?.find((item) => ['active', 'paused'].includes(item.status))?.id || list?.[0]?.id || null;
    if (nextId) setSelectedId(nextId);
    else {
      setSelectedId(null);
      setDetail(null);
    }
    setRefreshKey((value) => value + 1);
  };

  const saveChallenge = async (data) => {
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/recovery/${editing.id}`, data);
        toast.success('Challenge details saved.');
        setFormOpen(false);
        setEditing(null);
        await refresh(editing.id);
      } else {
        const result = await api.post('/recovery', data);
        toast.success('Your challenge is ready.');
        setFormOpen(false);
        await refresh(result.id);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const performAction = async (action, successMessage) => {
    setBusy(true);
    try {
      await action();
      toast.success(successMessage);
      setConfirmation(null);
      await refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const checkIn = () => performAction(
    () => api.post(`/recovery/${selectedId}/check-ins`, {}),
    'Progress recorded.'
  );

  const requestConfirmation = (title, message, confirmLabel, action) => {
    setConfirmation({ title, message, confirmLabel, action });
  };

  const saveNote = async (event) => {
    event.preventDefault();
    if (!noteBody.trim()) return;
    setNoteSaving(true);
    try {
      if (editingNote) {
        await api.patch(`/recovery/${selectedId}/notes/${editingNote.id}`, { body: noteBody });
        toast.success('Private note updated.');
      } else {
        await api.post(`/recovery/${selectedId}/notes`, { body: noteBody });
        toast.success('Private note saved.');
      }
      setNoteBody('');
      setEditingNote(null);
      setRefreshKey((value) => value + 1);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setNoteSaving(false);
    }
  };

  const deleteNote = (note) => requestConfirmation(
    'Delete this private note?',
    'This removes only the selected note. Your challenge and attempt history stay unchanged.',
    'Delete note',
    () => performAction(
      () => api.delete(`/recovery/${selectedId}/notes/${note.id}`),
      'Private note deleted.'
    )
  );

  const saveMilestone = async (event) => {
    event.preventDefault();
    const dayNumber = Number(milestoneDay);
    if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 3650 || !milestoneLabel.trim()) {
      toast.error('Enter a milestone day and label.');
      return;
    }
    setMilestoneSaving(true);
    try {
      await api.post(`/recovery/${selectedId}/milestones`, { day_number: dayNumber, label: milestoneLabel.trim() });
      setMilestoneDay('');
      setMilestoneLabel('');
      toast.success('Milestone added.');
      setRefreshKey((value) => value + 1);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setMilestoneSaving(false);
    }
  };

  const deleteMilestone = (milestone) => requestConfirmation(
    'Remove this milestone?',
    'This only removes the milestone; challenge progress and history stay unchanged.',
    'Remove milestone',
    () => performAction(
      () => api.delete(`/recovery/${selectedId}/milestones/${milestone.id}`),
      'Milestone removed.'
    )
  );

  const openEdit = () => {
    setEditing({
      ...detail.challenge,
      target_days: detail.challenge.current_attempt.target_days,
    });
    setFormOpen(true);
  };

  const status = detail?.challenge.status;
  const writable = status !== 'archived';

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1>Your recovery, at your pace</h1>
          <p>Private progress tracking without pressure or judgment.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>
          New challenge
        </Button>
      </div>

      <div className="hv-recovery-layout">
        <aside className="hv-recovery-sidebar">
          <Card>
            <CardHeader><h2>Your challenges</h2></CardHeader>
            <CardBody>
              {error ? (
                <EmptyState icon={AlertTriangle} title="Couldn't load challenges" text={error.message} action={<Button variant="primary" onClick={loadChallenges}>Try again</Button>} />
              ) : !challenges ? (
                <div aria-busy="true"><Skeleton height={44} /><Skeleton height={44} style={{ marginTop: 10 }} /></div>
              ) : challenges.length ? (
                <ul className="hv-recovery-list">
                  {challenges.map((challenge) => (
                    <li key={challenge.id}>
                      <button
                        type="button"
                        className={`hv-recovery-list__item ${selectedId === challenge.id ? 'is-selected' : ''}`}
                        onClick={() => setSelectedId(challenge.id)}
                        aria-current={selectedId === challenge.id ? 'true' : undefined}
                      >
                        <span className="hv-recovery-list__title">{challenge.name}</span>
                        <span className="hv-recovery-list__meta">
                          <StatusBadge status={challenge.status} />
                          {challenge.category && <small>{challenge.category}</small>}
                        </span>
                        <span className="hv-task-progress" role="progressbar" aria-label={`${challenge.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={challenge.stats.completion_percentage}>
                          <span style={{ width: `${challenge.stats.completion_percentage}%` }} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon={ShieldCheck} title="A fresh start, when you're ready" text="Create a challenge to track the kind of progress that matters to you." />
              )}
              <p className="hv-recovery-privacy"><LockKeyhole size={14} aria-hidden /> Your challenge details are private to your account.</p>
            </CardBody>
          </Card>
        </aside>

        <main className="hv-recovery-main">
          {detailError ? (
            <Card><EmptyState icon={AlertTriangle} title="Couldn't load this challenge" text={detailError.message} action={<Button variant="primary" onClick={() => loadDetail(selectedId)}>Try again</Button>} /></Card>
          ) : detailLoading || (!detail && selectedId) ? (
            <Card><CardBody aria-busy="true"><Skeleton height={28} /><Skeleton height={120} style={{ marginTop: 16 }} /></CardBody></Card>
          ) : detail ? (
            <>
              <Card className="hv-recovery-hero">
                <CardBody>
                  <div className="hv-recovery-hero__top">
                    <div>
                      <div className="hv-recovery-title">
                        <span className="hv-recovery-title__icon"><Heart size={20} aria-hidden /></span>
                        <div>
                          <h2>{detail.challenge.name}</h2>
                          <div className="hv-recovery-title__meta">
                            <StatusBadge status={status} />
                            {detail.challenge.category && <span>{detail.challenge.category}</span>}
                            <span>Attempt {detail.challenge.attempt}</span>
                          </div>
                        </div>
                      </div>
                      {detail.challenge.description && <p className="hv-recovery-description">{detail.challenge.description}</p>}
                    </div>
                    {writable && <Button size="sm" icon={Pencil} onClick={openEdit}>Edit</Button>}
                  </div>
                  <div className="hv-recovery-progress">
                    <div className="hv-recovery-progress__labels">
                      <span>{detail.challenge.stats.days_completed} check-in days completed</span>
                      <strong>{detail.challenge.stats.completion_percentage}%</strong>
                    </div>
                    <div className="hv-task-progress" role="progressbar" aria-label="Challenge completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={detail.challenge.stats.completion_percentage}>
                      <span style={{ width: `${detail.challenge.stats.completion_percentage}%` }} />
                    </div>
                    <div className="hv-recovery-progress__dates">
                      <span>Started {formatTaskDate(detail.challenge.current_attempt.start_date)}</span>
                      <span>Target {formatTaskDate(detail.challenge.stats.target_date)}</span>
                    </div>
                  </div>
                  <div className="hv-recovery-metrics">
                    <Metric label="Days completed" value={detail.challenge.stats.days_completed} />
                    <Metric label="Days remaining" value={detail.challenge.stats.days_remaining} />
                    <Metric label="Current streak" value={detail.challenge.stats.current_streak} suffix=" days" />
                    <Metric label="Longest streak" value={detail.challenge.stats.longest_streak} suffix=" days" />
                  </div>
                  {detail.challenge.motivation && (
                    <div className="hv-recovery-motivation">
                      <strong>Your reason</strong>
                      <p>{detail.challenge.motivation}</p>
                    </div>
                  )}
                  {status === 'active' && (
                    <div className="hv-recovery-actions">
                      <Button variant="primary" icon={Check} onClick={checkIn} disabled={busy}>Check in today</Button>
                      <Button icon={Pause} onClick={() => performAction(() => api.post(`/recovery/${selectedId}/pause`, {}), 'Challenge paused. Resume whenever you are ready.')} disabled={busy}>Pause</Button>
                      <Button
                        icon={Check}
                        onClick={() => requestConfirmation('Complete this challenge?', 'Mark this attempt complete. Your check-ins and earlier attempts will remain in your history.', 'Complete challenge', () => performAction(() => api.post(`/recovery/${selectedId}/complete`, {}), 'Challenge marked complete.'))}
                        disabled={busy || detail.challenge.stats.days_completed < detail.challenge.current_attempt.target_days}
                        title={detail.challenge.stats.days_completed < detail.challenge.current_attempt.target_days ? 'Complete all target check-in days first' : 'Complete this challenge'}
                      >
                        Complete
                      </Button>
                      <Button variant="ghost" icon={RotateCcw} onClick={() => requestConfirmation('Record a setback and restart?', 'Your current attempt will be preserved in history and a new attempt will begin today. This cannot be undone.', 'Restart challenge', () => performAction(() => api.post(`/recovery/${selectedId}/reset`, { confirmed: true }), 'A new attempt has started.'))} disabled={busy}>Setback & restart</Button>
                    </div>
                  )}
                  {status === 'paused' && (
                    <div className="hv-recovery-actions">
                      <Button variant="primary" icon={Play} onClick={() => performAction(() => api.post(`/recovery/${selectedId}/resume`, {}), 'Challenge resumed.')} disabled={busy}>Resume</Button>
                      <Button variant="ghost" icon={RotateCcw} onClick={() => requestConfirmation('Record a setback and restart?', 'Your current attempt will be preserved in history and a new attempt will begin today.', 'Restart challenge', () => performAction(() => api.post(`/recovery/${selectedId}/reset`, { confirmed: true }), 'A new attempt has started.'))} disabled={busy}>Setback & restart</Button>
                    </div>
                  )}
                  {writable && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={Archive}
                      className="hv-recovery-archive"
                      onClick={() => requestConfirmation('Archive this challenge?', 'The challenge will leave your active list, but its attempts, milestones, notes, and check-ins will stay in your account.', 'Archive challenge', () => performAction(() => api.post(`/recovery/${selectedId}/archive`, {}), 'Challenge archived.'))}
                      disabled={busy}
                    >
                      Archive
                    </Button>
                  )}
                </CardBody>
              </Card>

              <div className="hv-recovery-columns">
                <Card>
                  <CardHeader>
                    <h2>Milestones</h2>
                    <span className="hv-muted">{detail.challenge.milestones.filter((item) => item.completed).length} of {detail.challenge.milestones.length} reached</span>
                  </CardHeader>
                  <CardBody>
                    {detail.challenge.milestones.length ? (
                      <ul className="hv-recovery-milestones">
                        {detail.challenge.milestones.map((milestone) => (
                          <li key={milestone.id} className={milestone.completed ? 'is-completed' : ''}>
                            <span className="hv-recovery-milestones__mark">{milestone.completed ? <Check size={14} aria-hidden /> : <CircleHelp size={14} aria-hidden />}</span>
                            <span><strong>{milestone.label}</strong><small>After {milestone.day_number} check-in days</small></span>
                            {writable && <Button variant="ghost" size="sm" icon={Trash2} iconOnly onClick={() => deleteMilestone(milestone)} aria-label={`Remove ${milestone.label}`} />}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="hv-muted">Add milestones that feel meaningful to you.</p>
                    )}
                    {writable && (
                      <form className="hv-recovery-milestone-form" onSubmit={saveMilestone}>
                        <Field label="Day" type="number" min={1} max={detail.challenge.current_attempt.target_days} value={milestoneDay} onChange={(event) => setMilestoneDay(event.target.value)} />
                        <Field label="Milestone" value={milestoneLabel} maxLength={100} onChange={(event) => setMilestoneLabel(event.target.value)} placeholder="A meaningful moment" />
                        <Button type="submit" icon={Plus} loading={milestoneSaving} aria-label="Add milestone">Add</Button>
                      </form>
                    )}
                  </CardBody>
                </Card>

                <Card>
                  <CardHeader><h2>Private notes</h2><LockKeyhole size={15} aria-label="Private" /></CardHeader>
                  <CardBody>
                    <form className="hv-recovery-note-form" onSubmit={saveNote}>
                      <Field
                        label={editingNote ? 'Edit note' : 'Add a note'}
                        as="textarea"
                        value={noteBody}
                        maxLength={5000}
                        onChange={(event) => setNoteBody(event.target.value)}
                        placeholder="Write something for yourself…"
                        hint="Visible only in your authenticated account."
                      />
                      <div>
                        <Button type="submit" variant="primary" size="sm" loading={noteSaving} disabled={!noteBody.trim()}>
                          {editingNote ? 'Save note' : 'Save private note'}
                        </Button>
                        {editingNote && <Button size="sm" onClick={() => { setEditingNote(null); setNoteBody(''); }}>Cancel</Button>}
                      </div>
                    </form>
                    {detail.notes.length ? (
                      <ul className="hv-recovery-notes">
                        {detail.notes.map((note) => (
                          <li key={note.id}>
                            <div><time>{formatTaskDate(note.note_date)}</time><p>{note.body}</p></div>
                            <div className="hv-recovery-notes__actions">
                              <Button variant="ghost" size="sm" icon={Pencil} iconOnly aria-label="Edit note" onClick={() => { setEditingNote(note); setNoteBody(note.body); }} />
                              <Button variant="ghost" size="sm" icon={Trash2} iconOnly aria-label="Delete note" onClick={() => deleteNote(note)} />
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="hv-muted hv-recovery-note-empty">No notes yet. Add one whenever it feels useful.</p>
                    )}
                  </CardBody>
                </Card>
              </div>

              <div className="hv-recovery-columns">
                <Card>
                  <CardHeader><h2>Attempt history</h2></CardHeader>
                  <CardBody>
                    <ol className="hv-recovery-attempts">
                      {detail.attempts.map((attempt) => (
                        <li key={attempt.id}>
                          <span className="hv-recovery-attempts__dot" />
                          <div>
                            <div className="hv-recovery-attempts__title">
                              <strong>Attempt {attempt.attempt_number}</strong>
                              <StatusBadge status={attempt.status} />
                            </div>
                            <p>{formatTaskDate(attempt.start_date)} · {attempt.stats.days_completed} check-in days · longest streak {attempt.stats.longest_streak} days</p>
                            {attempt.ended_at && <small>Ended {formatTaskDate(String(attempt.ended_at).slice(0, 10))}</small>}
                          </div>
                        </li>
                      ))}
                    </ol>
                  </CardBody>
                </Card>

                <Card>
                  <CardHeader><h2>Check-in history</h2></CardHeader>
                  <CardBody>
                    {detail.activity.length ? (
                      <ul className="hv-recovery-activity">
                        {detail.activity.slice(0, 30).map((activity) => (
                          <li key={activity.id} className={activity.type === 'relapse' ? 'is-setback' : ''}>
                            <span>{activity.type === 'relapse' ? <RotateCcw size={15} aria-hidden /> : <Check size={15} aria-hidden />}</span>
                            <div>
                              <strong>{activity.type === 'relapse' ? 'Restart recorded' : 'Progress check-in'}</strong>
                              <time>{formatTaskDate(activity.log_date)}</time>
                              {activity.journal && <p>{activity.journal}</p>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="hv-muted">Your check-ins and restarts will appear here.</p>
                    )}
                  </CardBody>
                </Card>
              </div>

              {detail.challenge.motivation && (
                <p className="hv-recovery-encouragement"><Flame size={15} aria-hidden /> Progress can be personal and uneven. Your history is here to support you.</p>
              )}
            </>
          ) : (
            <Card>
              <EmptyState icon={ShieldCheck} title="Begin when you're ready" text="Create a private challenge to track a goal at your own pace." action={<Button variant="primary" icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>Create a challenge</Button>} />
            </Card>
          )}
        </main>
      </div>

      <RecoveryFormModal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        onSave={saveChallenge}
        initial={editing}
        saving={saving}
        timeZone={user.timezone}
      />
      <ConfirmDialog
        open={Boolean(confirmation)}
        title={confirmation?.title}
        message={confirmation?.message}
        confirmLabel={confirmation?.confirmLabel}
        loading={busy}
        onCancel={() => !busy && setConfirmation(null)}
        onConfirm={() => confirmation?.action()}
      />
    </>
  );
}
