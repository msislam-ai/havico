import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, BookOpenCheck, CalendarDays, ClipboardList, Plus, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { localToday } from '../utils/calendar';
import { formatDate } from '../utils/dateTime';
import { Card, CardBody } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/Modal';
import ExamFormModal from '../components/study/ExamFormModal';
import './Exams.css';

const emptyData = { exams: [], subjects: [] };

function dateLabel(date) {
  return formatDate(date);
}

function progressValue(exam) {
  return Math.max(0, Math.min(100, Number(exam.progress_percent) || 0));
}

export default function Exams() {
  const { profile } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = localToday(profile.user.timezone);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('upcoming');
  const [priority, setPriority] = useState('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [examData, subjectData] = await Promise.all([
        api.get('/exams'),
        api.get('/study/subjects?include_archived=true'),
      ]);
      setData({ exams: examData.exams, subjects: subjectData.subjects });
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (searchParams.get('new') === '1' && data) {
      setEditing(null);
      setFormOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, data]);

  const exams = useMemo(() => (data?.exams || []).filter((exam) => {
    const isUpcoming = exam.exam_date >= today;
    if (filter === 'upcoming' && !isUpcoming) return false;
    if (filter === 'past' && isUpcoming) return false;
    if (priority !== 'all' && exam.priority !== priority) return false;
    const value = search.trim().toLocaleLowerCase();
    return !value || [exam.title, exam.subject_name, exam.location, exam.exam_type]
      .some((field) => String(field || '').toLocaleLowerCase().includes(value));
  }), [data, filter, priority, search, today]);
  const hasFilters = Boolean(search.trim()) || priority !== 'all';
  const emptyTitle = !data?.exams.length
    ? 'No exams yet'
    : hasFilters ? 'No matching exams' : filter === 'past' ? 'No past exams' : filter === 'upcoming' ? 'No upcoming exams' : 'No exams';
  const emptyText = !data?.exams.length
    ? 'Add an exam to track its syllabus, revisions and preparation.'
    : hasFilters ? 'Try adjusting your search or filters.' : 'Your exams will appear here.';

  const save = async (form) => {
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/exams/${editing.id}`, form);
        toast.success('Exam updated.');
      } else {
        await api.post('/exams', form);
        toast.success('Exam created.');
      }
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const deleteExam = async () => {
    try {
      await api.delete(`/exams/${deleting.id}`);
      toast.success('Exam deleted.');
      setDeleting(null);
      await load();
    } catch (deleteError) {
      toast.error(deleteError.message);
    }
  };

  if (!data && error) {
    return <Card><EmptyState icon={AlertTriangle} title="Couldn't load exams" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} /></Card>;
  }

  return (
    <div className="hv-exams-page">
      <div className="hv-page-head hv-exams-page__head">
        <div>
          <h1>Exam Planner</h1>
          <p>Prepare with a clear syllabus, revision checklist and study plan.</p>
        </div>
        <div className="hv-exams-page__actions">
          <Link to="/study" className="hv-btn hv-btn--secondary">Study management</Link>
          <Button variant="primary" icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>Add exam</Button>
        </div>
      </div>

      <div className="hv-exams-toolbar">
        <div className="hv-exams-tabs" role="group" aria-label="Filter exams by date">
          {['upcoming', 'all', 'past'].map((value) => (
            <Button key={value} size="sm" variant={filter === value ? 'primary' : 'secondary'} onClick={() => setFilter(value)}>
              {value === 'all' ? 'All exams' : value === 'past' ? 'Past' : 'Upcoming'}
            </Button>
          ))}
        </div>
        <Field label="Search exams" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, subject or location" />
        <Field label="Priority" as="select" value={priority} onChange={(event) => setPriority(event.target.value)}>
          <option value="all">All priorities</option>
          <option value="low">Low</option><option value="medium">Medium</option>
          <option value="high">High</option><option value="urgent">Urgent</option>
        </Field>
      </div>

      {error && <div className="hv-exams-error" role="alert">{error.message}<Button size="sm" onClick={load}>Retry</Button></div>}

      {!data ? (
        <div className="hv-exams-grid" aria-busy="true">{[0, 1, 2].map((item) => <Card key={item}><CardBody><Skeleton height={160} /></CardBody></Card>)}</div>
      ) : exams.length ? (
        <div className="hv-exams-grid">
          {exams.map((exam) => (
            <Card className="hv-exam-card" key={exam.id}>
              <CardBody>
                <div className="hv-exam-card__top">
                  <div className="hv-exam-card__title">
                    <span className="hv-exam-card__subject" style={{ '--exam-color': exam.subject_color || 'var(--primary)' }}>
                      {exam.subject_name || 'No subject'}
                    </span>
                    <h2><Link to={`/exams/${exam.id}`}>{exam.title}</Link></h2>
                  </div>
                  <Badge tone={exam.priority === 'urgent' || exam.priority === 'high' ? 'warning' : undefined}>{exam.priority}</Badge>
                </div>
                <div className="hv-exam-card__meta">
                  <span><CalendarDays size={15} aria-hidden />{dateLabel(exam.exam_date)}{exam.exam_time ? ` · ${exam.exam_time}` : ''}</span>
                  <span>{exam.exam_type}</span>
                  <span>{exam.days_remaining < 0 ? `${Math.abs(exam.days_remaining)} days ago` : exam.days_remaining === 0 ? 'Today' : `${exam.days_remaining} days left`}</span>
                  {exam.location && <span>{exam.location}</span>}
                </div>
                <div className="hv-exam-card__progress">
                  <div><span>Preparation</span><strong>{progressValue(exam)}%</strong></div>
                  <div className="hv-exam-progress" role="progressbar" aria-label={`${exam.title} preparation`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressValue(exam)}>
                    <span style={{ width: `${progressValue(exam)}%` }} />
                  </div>
                  <small>{exam.syllabus_completed}/{exam.syllabus_total} syllabus topics · {exam.revision_completed}/{exam.revision_total} revision items</small>
                </div>
                <div className="hv-exam-card__bottom">
                  <Badge>{exam.preparation.replace('_', ' ')}</Badge>
                  <div>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditing(exam); setFormOpen(true); }} aria-label={`Edit ${exam.title}`}><ClipboardList size={15} aria-hidden /></Button>
                    <Button variant="ghost" size="sm" iconOnly onClick={() => setDeleting(exam)} aria-label={`Delete ${exam.title}`}><Trash2 size={15} aria-hidden /></Button>
                  </div>
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={data.exams.length ? Search : BookOpenCheck}
            title={emptyTitle}
            text={emptyText}
            action={!data.exams.length && <Button variant="primary" icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>Add exam</Button>}
          />
        </Card>
      )}

      <ExamFormModal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        exam={editing}
        subjects={data?.subjects || []}
        date={today}
        onSave={save}
        saving={saving}
      />
      <ConfirmDialog
        open={!!deleting}
        title="Delete exam?"
        message={deleting ? `Delete "${deleting.title}" and its syllabus and revision checklists? Linked planned study blocks will be kept without an exam link.` : ''}
        confirmLabel="Delete exam"
        danger
        onCancel={() => setDeleting(null)}
        onConfirm={deleteExam}
      />
    </div>
  );
}
