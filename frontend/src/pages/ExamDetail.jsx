import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CalendarDays,
  Check,
  Clock3,
  Pencil,
  Plus,
  Trash2,
  Trophy,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { localToday, shiftCalendarDate } from '../utils/calendar';
import { formatDate } from '../utils/dateTime';
import { Card, CardBody } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import Modal, { ConfirmDialog } from '../components/ui/Modal';
import ExamFormModal from '../components/study/ExamFormModal';
import StudyPlanModal from '../components/study/StudyPlanModal';
import './Exams.css';

function dateLabel(date) {
  return formatDate(date);
}

function emptyResult(exam) {
  return {
    obtained_marks: exam?.obtained_marks || '',
    total_marks: exam?.total_marks || '',
    grade: exam?.grade || '',
    result_date: exam?.result_date || '',
    performance_notes: exam?.performance_notes || '',
  };
}

export default function ExamDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const toast = useToast();
  const today = localToday(profile.user.timezone);
  const [detail, setDetail] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [topics, setTopics] = useState([]);
  const [plans, setPlans] = useState([]);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [saving, setSaving] = useState(false);
  const [resultForm, setResultForm] = useState(emptyResult(null));
  const [syllabusTitle, setSyllabusTitle] = useState('');
  const [studyTopicId, setStudyTopicId] = useState('');
  const [revisionTitle, setRevisionTitle] = useState('');
  const [deletingEntry, setDeletingEntry] = useState(null);
  const [deletingExam, setDeletingExam] = useState(false);
  const [deletingPlan, setDeletingPlan] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [examData, subjectData] = await Promise.all([
        api.get(`/exams/${id}`),
        api.get('/study/subjects?include_archived=true'),
      ]);
      const exam = examData.exam;
      const from = shiftCalendarDate(exam.exam_date, -365);
      const [planData, topicData] = await Promise.all([
        api.get(`/study/plans?from=${from}&to=${exam.exam_date}&exam_id=${exam.id}`),
        exam.subject_id ? api.get(`/study/subjects/${exam.subject_id}/topics`) : Promise.resolve({ topics: [] }),
      ]);
      setDetail(examData);
      setSubjects(subjectData.subjects);
      setPlans(planData.plans);
      setTopics(topicData.topics);
      setResultForm(emptyResult(exam));
    } catch (loadError) {
      setError(loadError);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const exam = detail?.exam;
  const progress = Number(exam?.progress_percent || 0);
  const activeSubjects = subjects.filter((subject) => !subject.archived);
  const canPlanStudy = Boolean(exam?.subject_id && exam.exam_date >= today && activeSubjects.some((subject) => subject.id === exam.subject_id));

  const saveExam = async (data) => {
    setSaving(true);
    try {
      await api.patch(`/exams/${id}`, data);
      toast.success('Exam updated.');
      setEditing(false);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const saveResult = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.patch(`/exams/${id}`, {
        obtained_marks: resultForm.obtained_marks.trim() || null,
        total_marks: resultForm.total_marks.trim() || null,
        grade: resultForm.grade.trim() || null,
        result_date: resultForm.result_date || null,
        performance_notes: resultForm.performance_notes.trim() || null,
      });
      toast.success('Exam result saved.');
      setResultOpen(false);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const addSyllabusTopic = async (event) => {
    event.preventDefault();
    const data = studyTopicId
      ? { study_topic_id: Number(studyTopicId), ...(syllabusTitle.trim() ? { title: syllabusTitle.trim() } : {}) }
      : { title: syllabusTitle.trim() };
    try {
      await api.post(`/exams/${id}/syllabus`, data);
      setSyllabusTitle('');
      setStudyTopicId('');
      toast.success('Syllabus topic added.');
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    }
  };

  const updateSyllabusStatus = async (item, status) => {
    try {
      await api.patch(`/exams/${id}/syllabus/${item.id}`, { status });
      await load();
    } catch (updateError) {
      toast.error(updateError.message);
    }
  };

  const addRevision = async (event) => {
    event.preventDefault();
    try {
      await api.post(`/exams/${id}/revisions`, { title: revisionTitle.trim() });
      setRevisionTitle('');
      toast.success('Revision item added.');
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    }
  };

  const toggleRevision = async (item) => {
    try {
      await api.patch(`/exams/${id}/revisions/${item.id}`, { completed: !item.completed });
      await load();
    } catch (updateError) {
      toast.error(updateError.message);
    }
  };

  const deleteEntry = async () => {
    const route = deletingEntry.type === 'syllabus' ? 'syllabus' : 'revisions';
    try {
      await api.delete(`/exams/${id}/${route}/${deletingEntry.item.id}`);
      toast.success(deletingEntry.type === 'syllabus' ? 'Syllabus topic removed.' : 'Revision item removed.');
      setDeletingEntry(null);
      await load();
    } catch (deleteError) {
      toast.error(deleteError.message);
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
      setPlanOpen(false);
      setEditingPlan(null);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const deleteStudyPlan = async () => {
    try {
      await api.delete(`/study/plans/${deletingPlan.id}`);
      setDeletingPlan(null);
      toast.success('Study block removed.');
      await load();
    } catch (deleteError) {
      toast.error(deleteError.message);
    }
  };

  const deleteExam = async () => {
    try {
      await api.delete(`/exams/${id}`);
      toast.success('Exam deleted.');
      navigate('/exams');
    } catch (deleteError) {
      toast.error(deleteError.message);
    }
  };

  if (!detail && error) {
    return <Card><EmptyState icon={AlertTriangle} title="Couldn't load this exam" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} /></Card>;
  }
  if (!detail) return <div aria-busy="true"><Skeleton height={420} /></div>;

  return (
    <div className="hv-exams-page hv-exam-detail">
      <div className="hv-exam-detail__back">
        <Link to="/exams"><ArrowLeft size={16} aria-hidden /> All exams</Link>
      </div>
      <div className="hv-page-head hv-exam-detail__head">
        <div>
          <span className="hv-exam-card__subject" style={{ '--exam-color': exam.subject_color || 'var(--primary)' }}>{exam.subject_name || 'No subject'}</span>
          <h1>{exam.title}</h1>
          <p>
            <CalendarDays size={15} aria-hidden /> {dateLabel(exam.exam_date)}
            {exam.exam_time ? ` · ${exam.exam_time}` : ' · All day'}
            {exam.location ? ` · ${exam.location}` : ''}
          </p>
        </div>
        <div className="hv-exams-page__actions">
          <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>
          <Button variant="danger" icon={Trash2} onClick={() => setDeletingExam(true)}>Delete</Button>
        </div>
      </div>

      {error && <div className="hv-exams-error" role="alert">{error.message}<Button size="sm" onClick={load}>Retry</Button></div>}

      <section className="hv-exam-detail__overview">
        <Card><CardBody>
          <span className="hv-exam-detail__stat-label"><Clock3 size={15} aria-hidden /> Countdown</span>
          <strong>{exam.days_remaining < 0 ? `${Math.abs(exam.days_remaining)} days ago` : exam.days_remaining === 0 ? 'Today' : `${exam.days_remaining} days`}</strong>
          <span className="hv-muted">{exam.days_remaining > 0 ? 'until exam day' : exam.days_remaining === 0 ? 'Your exam is today' : 'since exam day'}</span>
        </CardBody></Card>
        <Card><CardBody>
          <span className="hv-exam-detail__stat-label"><BookOpenCheck size={15} aria-hidden /> Preparation</span>
          <strong>{progress}%</strong>
          <div className="hv-exam-progress" role="progressbar" aria-label="Exam preparation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <span style={{ width: `${progress}%` }} />
          </div>
          <span className="hv-muted">{exam.completed} of {exam.total} checklist items complete</span>
        </CardBody></Card>
        <Card><CardBody>
          <span className="hv-exam-detail__stat-label"><Trophy size={15} aria-hidden /> Priority</span>
          <strong className="hv-exam-detail__capitalize">{exam.priority}</strong>
          <span className="hv-muted">{exam.preparation.replace('_', ' ')}</span>
        </CardBody></Card>
      </section>

      <div className="hv-exam-detail__grid">
        <Card className="hv-exam-detail__section">
          <div className="hv-card__header">
            <div><h2>Syllabus checklist</h2><p>{exam.syllabus_percent}% complete</p></div>
            <Badge>{exam.syllabus_completed}/{exam.syllabus_total}</Badge>
          </div>
          <CardBody>
            {exam.syllabus && <p className="hv-exam-detail__notes">{exam.syllabus}</p>}
            <form className="hv-exam-inline-form" onSubmit={addSyllabusTopic}>
              <Field label="Add topic from Study" as="select" value={studyTopicId} onChange={(event) => setStudyTopicId(event.target.value)} disabled={!exam.subject_id}>
                <option value="">Custom syllabus topic</option>
                {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
              </Field>
              <Field label="Topic title" value={syllabusTitle} onChange={(event) => setSyllabusTitle(event.target.value)} placeholder={studyTopicId ? 'Optional title override' : 'Enter a syllabus topic'} required={!studyTopicId} />
              <Button variant="primary" icon={Plus} type="submit">Add topic</Button>
            </form>
            {detail.syllabus_topics.length ? (
              <div className="hv-exam-checklist">
                {detail.syllabus_topics.map((item) => (
                  <div className="hv-exam-checklist__row" key={item.id}>
                    <span className={item.status === 'done' ? 'is-done' : ''}>{item.title}</span>
                    {item.study_topic_id && <small>Linked to Study</small>}
                    <Field label={`Status for ${item.title}`} className="hv-exam-checklist__status" as="select" value={item.status} onChange={(event) => updateSyllabusStatus(item, event.target.value)}>
                      <option value="not_started">Not started</option>
                      <option value="in_progress">In progress</option>
                      <option value="done">Completed</option>
                    </Field>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => setDeletingEntry({ type: 'syllabus', item })} aria-label={`Remove ${item.title}`}><Trash2 size={14} aria-hidden /></Button>
                  </div>
                ))}
              </div>
            ) : <p className="hv-exam-detail__empty">Add a syllabus topic to track preparation progress.</p>}
          </CardBody>
        </Card>

        <Card className="hv-exam-detail__section">
          <div className="hv-card__header">
            <div><h2>Revision checklist</h2><p>Keep revision sessions organized.</p></div>
            <Badge>{exam.revision_completed}/{exam.revision_total}</Badge>
          </div>
          <CardBody>
            <form className="hv-exam-inline-form hv-exam-inline-form--revision" onSubmit={addRevision}>
              <Field label="New revision item" value={revisionTitle} onChange={(event) => setRevisionTitle(event.target.value)} placeholder="e.g. Review chapter 4" required maxLength={200} />
              <Button variant="primary" icon={Plus} type="submit">Add</Button>
            </form>
            {detail.revision_items.length ? (
              <div className="hv-exam-checklist">
                {detail.revision_items.map((item) => (
                  <div className={`hv-exam-checklist__row ${item.completed ? 'is-completed' : ''}`} key={item.id}>
                    <button className="hv-exam-checklist__toggle" type="button" onClick={() => toggleRevision(item)} aria-label={`${item.completed ? 'Mark incomplete' : 'Complete'} ${item.title}`}>
                      {item.completed && <Check size={15} aria-hidden />}
                    </button>
                    <span className={item.completed ? 'is-done' : ''}>{item.title}</span>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => setDeletingEntry({ type: 'revision', item })} aria-label={`Remove ${item.title}`}><Trash2 size={14} aria-hidden /></Button>
                  </div>
                ))}
              </div>
            ) : <p className="hv-exam-detail__empty">No revision items yet.</p>}
          </CardBody>
        </Card>

        <Card className="hv-exam-detail__section">
          <div className="hv-card__header">
            <div><h2>Study plan</h2><p>Planned blocks link to Study Management; actual focus sessions stay in Focus Timer.</p></div>
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => { setEditingPlan(null); setPlanOpen(true); }} disabled={!canPlanStudy}>Plan study</Button>
          </div>
          <CardBody>
            {plans.length ? (
              <div className="hv-exam-study-plans">
                {plans.map((plan) => (
                  <div className="hv-exam-study-plan" key={plan.id}>
                    <CalendarDays size={16} aria-hidden />
                    <div><strong>{plan.topic_title || plan.subject_name}</strong><span>{dateLabel(plan.planned_date)} · {plan.planned_min} min</span></div>
                    <Badge>{plan.status}</Badge>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditingPlan(plan); setPlanOpen(true); }} aria-label="Edit study block"><Pencil size={14} aria-hidden /></Button>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => setDeletingPlan(plan)} aria-label="Delete study block"><Trash2 size={14} aria-hidden /></Button>
                  </div>
                ))}
              </div>
            ) : <p className="hv-exam-detail__empty">{exam.exam_date < today ? 'The exam has passed; planned study history remains available above.' : canPlanStudy ? 'Plan a study block leading up to this exam.' : 'Assign an active Study subject to this exam to create linked Study plans.'}</p>}
          </CardBody>
        </Card>

        <Card className="hv-exam-detail__section">
          <div className="hv-card__header">
            <div><h2>Exam details</h2><p>Instructions and personal notes.</p></div>
          </div>
          <CardBody>
            <div className="hv-exam-detail__copy">
              <div><strong>Exam type</strong><p className="hv-exam-detail__capitalize">{exam.exam_type}</p></div>
              {exam.instructions && <div><strong>Instructions</strong><p>{exam.instructions}</p></div>}
              {exam.location && <div><strong>Location</strong><p>{exam.location}</p></div>}
              {exam.notes && <div><strong>Notes</strong><p>{exam.notes}</p></div>}
              {!exam.instructions && !exam.location && !exam.notes && <p className="hv-exam-detail__empty">No additional details.</p>}
            </div>
          </CardBody>
        </Card>

        <Card className="hv-exam-detail__section">
          <div className="hv-card__header">
            <div><h2>Results</h2><p>Results are optional and can be recorded when available.</p></div>
            <Button size="sm" variant="secondary" icon={Trophy} onClick={() => setResultOpen(true)}>Record result</Button>
          </div>
          <CardBody>
            <div className="hv-exam-detail__copy">
              {exam.obtained_marks !== null || exam.total_marks !== null || exam.grade ? (
                <>
                  {(exam.obtained_marks !== null || exam.total_marks !== null) && <div><strong>Marks</strong><p>{exam.obtained_marks ?? '—'} / {exam.total_marks ?? '—'}</p></div>}
                  {exam.grade && <div><strong>Grade</strong><p>{exam.grade}</p></div>}
                  {exam.result_date && <div><strong>Result date</strong><p>{dateLabel(exam.result_date)}</p></div>}
                  {exam.performance_notes && <div><strong>Performance notes</strong><p>{exam.performance_notes}</p></div>}
                </>
              ) : <p className="hv-exam-detail__empty">No result recorded.</p>}
            </div>
          </CardBody>
        </Card>
      </div>

      <ExamFormModal open={editing} onClose={() => setEditing(false)} exam={exam} subjects={subjects} date={today} onSave={saveExam} saving={saving} />
      <StudyPlanModal
        open={planOpen}
        onClose={() => { setPlanOpen(false); setEditingPlan(null); }}
        plan={editingPlan}
        subjects={activeSubjects}
        exams={[exam]}
        initialExamId={exam.id}
        date={today}
        onSave={savePlan}
        saving={saving}
      />
      <Modal
        open={resultOpen}
        title="Record exam result"
        onClose={() => setResultOpen(false)}
        className="hv-exam-modal"
        actions={<><Button onClick={() => setResultOpen(false)} disabled={saving}>Cancel</Button><Button variant="primary" type="submit" form="hv-exam-result-form" loading={saving}>Save result</Button></>}
      >
        <form id="hv-exam-result-form" className="hv-exam-form" onSubmit={saveResult}>
          <div className="hv-form-grid">
            <Field label="Obtained marks" type="number" min="0" step="0.01" value={resultForm.obtained_marks} onChange={(event) => setResultForm((current) => ({ ...current, obtained_marks: event.target.value }))} />
            <Field label="Total marks" type="number" min="0.01" step="0.01" value={resultForm.total_marks} onChange={(event) => setResultForm((current) => ({ ...current, total_marks: event.target.value }))} />
            <Field label="Grade (optional)" value={resultForm.grade} onChange={(event) => setResultForm((current) => ({ ...current, grade: event.target.value }))} maxLength={20} />
            <Field label="Result date (optional)" type="date" value={resultForm.result_date} onChange={(event) => setResultForm((current) => ({ ...current, result_date: event.target.value }))} />
          </div>
          <Field label="Performance notes (optional)" as="textarea" value={resultForm.performance_notes} onChange={(event) => setResultForm((current) => ({ ...current, performance_notes: event.target.value }))} rows={3} maxLength={20000} />
        </form>
      </Modal>
      <ConfirmDialog
        open={!!deletingEntry}
        title={deletingEntry?.type === 'syllabus' ? 'Remove syllabus topic?' : 'Remove revision item?'}
        message={deletingEntry ? `Remove "${deletingEntry.item.title}" from this exam checklist?` : ''}
        confirmLabel="Remove"
        danger
        onCancel={() => setDeletingEntry(null)}
        onConfirm={deleteEntry}
      />
      <ConfirmDialog
        open={deletingExam}
        title="Delete exam?"
        message={`Delete "${exam.title}" and its syllabus and revision checklists? Linked planned study blocks will remain without an exam link.`}
        confirmLabel="Delete exam"
        danger
        onCancel={() => setDeletingExam(false)}
        onConfirm={deleteExam}
      />
      <ConfirmDialog
        open={!!deletingPlan}
        title="Delete planned study block?"
        message="This only removes the planned block; completed focus sessions remain in Focus Timer history."
        confirmLabel="Delete plan"
        danger
        onCancel={() => setDeletingPlan(null)}
        onConfirm={deleteStudyPlan}
      />
    </div>
  );
}
