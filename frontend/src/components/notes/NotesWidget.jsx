import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, FileText, Plus } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';

function excerpt(html = '') {
  const document = new DOMParser().parseFromString(html, 'text/html');
  return document.body.textContent?.trim() || 'Empty note';
}

export default function NotesWidget() {
  const toast = useToast();
  const navigate = useNavigate();
  const [notes, setNotes] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const { notes: result } = await api.get('/notes?sort=updated_desc');
      if (requestId !== requestIdRef.current) return;
      setNotes(result.slice(0, 4));
      setError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(['/notes'], () => load({ silent: true }));
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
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
    <section className="hv-notes-tray" aria-label="Recent notes">
      <div className="hv-notes-tray__head">
        <h2>Recent notes</h2>
        <Button size="sm" variant="ghost" icon={Plus} loading={creating} onClick={createNote}>
          Quick note
        </Button>
      </div>

      {error ? (
        <div className="hv-alert hv-w-error" role="alert">
          <span>{error.message}</span>
          <Button size="sm" variant="secondary" onClick={() => load()}>Try again</Button>
        </div>
      ) : !notes ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={34} />
          <Skeleton height={34} />
        </div>
      ) : notes.length ? (
        <ul className="hv-notes-tray__list">
          {notes.map((note) => (
            <li key={note.id} className="hv-notes-tray__item">
              <Link to={`/notes?note=${encodeURIComponent(note.id)}`} className="hv-notes-tray__link">
                <strong>{note.title || 'Untitled'}</strong>
                <span>{excerpt(note.content)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          compact
          icon={FileText}
          title="Start capturing ideas"
          text="Your recent and pinned notes will appear here."
          action={<Button size="sm" variant="primary" icon={Plus} loading={creating} onClick={createNote}>Create a note</Button>}
        />
      )}

      <div className="hv-w-footer">
        <span />
        <Link to="/notes" className="hv-w-link">
          View all notes <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
    </section>
  );
}
