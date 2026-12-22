import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FileText, Plus } from 'lucide-react';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';

function excerpt(html = '') {
  const document = new DOMParser().parseFromString(html, 'text/html');
  return document.body.textContent?.trim() || 'No content yet';
}

export default function NotesWidget() {
  const toast = useToast();
  const navigate = useNavigate();
  const [notes, setNotes] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const { notes: result } = await api.get('/notes?sort=updated_desc');
      setNotes(result.slice(0, 4));
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createNote = async () => {
    setCreating(true);
    try {
      const { note } = await api.post('/notes', { title: 'Untitled', content: '' });
      navigate(`/notes?note=${encodeURIComponent(note.id)}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Card className="hv-widget hv-notes-widget">
      <CardHeader>
        <h3 className="hv-widget__title">Recent notes</h3>
        <Button size="sm" variant="ghost" icon={Plus} loading={creating} onClick={createNote}>Quick note</Button>
      </CardHeader>
      <CardBody>
        {error ? (
          <div className="hv-alert" role="alert">
            <p>{error.message}</p>
            <Button size="sm" variant="secondary" onClick={load}>Try again</Button>
          </div>
        ) : !notes ? (
          <div aria-busy="true"><Skeleton height={100} /></div>
        ) : notes.length ? (
          <ul className="hv-notes-widget__list">
            {notes.map((note) => (
              <li key={note.id}>
                <Link to={`/notes?note=${encodeURIComponent(note.id)}`}>
                  <strong>{note.title}</strong>
                  <span>{excerpt(note.content)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={FileText}
            title="Start capturing ideas"
            text="Your recent and pinned notes will appear here."
            action={<Button size="sm" variant="primary" icon={Plus} loading={creating} onClick={createNote}>Create a note</Button>}
          />
        )}
        <div className="hv-notes-widget__footer">
          <Link to="/notes">View all notes</Link>
        </div>
      </CardBody>
    </Card>
  );
}
