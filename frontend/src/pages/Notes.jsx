import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Archive, Bold, CheckSquare, Code, Copy, Heart, Italic, Link as LinkIcon, List,
  ListOrdered, LoaderCircle, Pencil, Pin, Plus, Redo2, Search, Strikethrough,
  Trash2, Underline, Undo2, X,
} from 'lucide-react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import LinkExtension from '@tiptap/extension-link';
import UnderlineExtension from '@tiptap/extension-underline';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import Button from '../components/ui/Button';
import Field from '../components/ui/Field';
import EmptyState from '../components/ui/EmptyState';
import Skeleton from '../components/ui/Skeleton';
import Badge from '../components/ui/Badge';
import Modal, { ConfirmDialog } from '../components/ui/Modal';
import HintBanner from '../components/ui/HintBanner';
import AdvancedOptions from '../components/ui/AdvancedOptions';
import './Notes.css';

function plainText(html = '') {
  const document = new DOMParser().parseFromString(html, 'text/html');
  return document.body.textContent || '';
}

function draftKey(userId, noteId) {
  return `havico:notes:draft:${userId}:${noteId}`;
}

function draftDiffers(draft, note) {
  return draft.title !== note.title ||
    draft.content !== (note.content || '') ||
    draft.category !== (note.category || null) ||
    JSON.stringify(draft.tags || []) !== JSON.stringify(note.tags || []) ||
    String(draft.folder_id || '') !== String(note.folder_id || '') ||
    ['project_id', 'task_id', 'goal_id', 'subject_id'].some(
      (field) => String(draft[field] || '') !== String(note[field] || '')
    );
}

function ToolbarButton({ label, active, onClick, children, disabled }) {
  return (
    <button
      type="button"
      className={`hv-note-toolbar__button ${active ? 'is-active' : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function NoteEditor({ note, userId, onSaved, onConflict }) {
  const toast = useToast();
  const [title, setTitle] = useState(note.title);
  const [category, setCategory] = useState(note.category || '');
  const [tagsText, setTagsText] = useState((note.tags || []).join(', '));
  const [folderId, setFolderId] = useState(note.folder_id == null ? '' : String(note.folder_id));
  const [folders, setFolders] = useState([]);
  const [related, setRelated] = useState({
    project_id: note.project_id == null ? '' : String(note.project_id),
    task_id: note.task_id == null ? '' : String(note.task_id),
    goal_id: note.goal_id == null ? '' : String(note.goal_id),
    subject_id: note.subject_id == null ? '' : String(note.subject_id),
  });
  const [relatedOptions, setRelatedOptions] = useState({ projects: [], tasks: [], goals: [], subjects: [] });
  const [saveState, setSaveState] = useState('saved');
  const [recoveryDraft, setRecoveryDraft] = useState(null);
  const [conflictNote, setConflictNote] = useState(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState('');
  const versionRef = useRef(note.content_version);
  const pendingRef = useRef(null);
  const savingRef = useRef(false);
  const timerRef = useRef(null);
  const editorRef = useRef(null);
  const scheduleSaveRef = useRef(null);

  const editor = useEditor({
    extensions: [
      StarterKit,
      UnderlineExtension,
      LinkExtension.configure({ openOnClick: false, autolink: true, linkOnPaste: true }),
      TaskList,
      TaskItem.configure({ nested: true }),
    ],
    content: note.content || '',
    editorProps: { attributes: { class: 'hv-note-editor__content', 'aria-label': 'Note content' } },
    onUpdate: ({ editor: currentEditor }) => {
      editorRef.current = currentEditor;
      scheduleSaveRef.current?.();
    },
  });

  const makeSnapshot = useCallback((overrides = {}) => ({
    title: (overrides.title ?? title).trim() || 'Untitled',
    content: overrides.content ?? editorRef.current?.getHTML() ?? note.content ?? '',
    category: (overrides.category ?? category).trim() || null,
    tags: [...new Set((overrides.tagsText ?? tagsText).split(',').map((tag) => tag.trim()).filter(Boolean))].slice(0, 30),
    folder_id: (overrides.folderId ?? folderId) || null,
    project_id: (overrides.related?.project_id ?? related.project_id) || null,
    task_id: (overrides.related?.task_id ?? related.task_id) || null,
    goal_id: (overrides.related?.goal_id ?? related.goal_id) || null,
    subject_id: (overrides.related?.subject_id ?? related.subject_id) || null,
  }), [category, folderId, note.content, related, tagsText, title]);

  const drainSaveQueue = useCallback(async () => {
    if (savingRef.current || !pendingRef.current || conflictNote) return;
    clearTimeout(timerRef.current);
    savingRef.current = true;
    while (pendingRef.current && !conflictNote) {
      const payload = pendingRef.current;
      pendingRef.current = null;
      setSaveState('saving');
      try {
        const result = await api.put(`/notes/${note.id}`, {
          ...payload,
          content_version: versionRef.current,
        });
        versionRef.current = result.note.content_version;
        try {
          sessionStorage.removeItem(draftKey(userId, note.id));
        } catch {
          // The server copy remains authoritative when browser storage is unavailable.
        }
        onSaved(result.note);
        setSaveState(pendingRef.current ? 'saving' : 'saved');
      } catch (error) {
        if (error.status === 409 && error.conflicts?.note) {
          setConflictNote(error.conflicts.note);
          onConflict(error.conflicts.note);
          setSaveState('conflict');
          savingRef.current = false;
          return;
        }
        try {
          sessionStorage.setItem(draftKey(userId, note.id), JSON.stringify({
            ...payload,
            content_version: versionRef.current,
            saved_at: Date.now(),
          }));
        } catch {
          // Storage quota/private mode errors must not mask the API error.
        }
        setSaveState('error');
        toast.error(error.message);
        savingRef.current = false;
        return;
      }
    }
    savingRef.current = false;
  }, [conflictNote, note.id, onConflict, onSaved, toast, userId]);

  function scheduleSave(overrides) {
    if (!editorRef.current) return;
    const snapshot = makeSnapshot(overrides);
    try {
      sessionStorage.setItem(draftKey(userId, note.id), JSON.stringify({
        ...snapshot,
        content_version: versionRef.current,
        saved_at: Date.now(),
      }));
    } catch {
      // Autosave remains available even when sessionStorage is disabled.
    }
    pendingRef.current = snapshot;
    setSaveState('unsaved');
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      drainSaveQueue();
    }, 750);
  }
  scheduleSaveRef.current = () => scheduleSave();

  useEffect(() => {
    Promise.all([
      api.get('/notes/folders'),
      api.get('/projects?include_archived=true'),
      api.get('/tasks?sort=created_desc'),
      api.get('/goals?include_archived=true'),
      api.get('/study/subjects?include_archived=true'),
    ]).then(([folderData, projectData, taskData, goalData, subjectData]) => {
      setFolders(folderData.folders);
      setRelatedOptions({
        projects: projectData.projects,
        tasks: taskData.tasks,
        goals: goalData.goals,
        subjects: subjectData.subjects,
      });
    }).catch((error) => toast.error(error.message));
  }, [toast]);

  useEffect(() => {
    versionRef.current = note.content_version;
    setTitle(note.title);
    setCategory(note.category || '');
    setTagsText((note.tags || []).join(', '));
    setFolderId(note.folder_id == null ? '' : String(note.folder_id));
    setRelated({
      project_id: note.project_id == null ? '' : String(note.project_id),
      task_id: note.task_id == null ? '' : String(note.task_id),
      goal_id: note.goal_id == null ? '' : String(note.goal_id),
      subject_id: note.subject_id == null ? '' : String(note.subject_id),
    });
    setConflictNote(null);
    pendingRef.current = null;
    setSaveState('saved');
    editor?.commands.setContent(note.content || '', false);
    editorRef.current = editor;
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey(userId, note.id)) || 'null');
      if (draft && draft.content_version === note.content_version && draftDiffers(draft, note)) {
        setRecoveryDraft(draft);
      } else {
        setRecoveryDraft(null);
      }
    } catch {
      setRecoveryDraft(null);
    }
  }, [editor, note.id, userId]);

  useEffect(() => {
    if (!conflictNote && pendingRef.current) drainSaveQueue();
  }, [conflictNote, drainSaveQueue]);

  useEffect(() => () => {
    clearTimeout(timerRef.current);
  }, []);

  const restoreDraft = () => {
    if (!recoveryDraft) return;
    setTitle(recoveryDraft.title);
    setCategory(recoveryDraft.category || '');
    setTagsText((recoveryDraft.tags || []).join(', '));
    setFolderId(recoveryDraft.folder_id || '');
    setRelated({
      project_id: recoveryDraft.project_id || '',
      task_id: recoveryDraft.task_id || '',
      goal_id: recoveryDraft.goal_id || '',
      subject_id: recoveryDraft.subject_id || '',
    });
    editor?.commands.setContent(recoveryDraft.content || '');
    setRecoveryDraft(null);
    setSaveState('unsaved');
    pendingRef.current = recoveryDraft;
    drainSaveQueue();
  };

  const discardDraft = () => {
    try {
      sessionStorage.removeItem(draftKey(userId, note.id));
    } catch {
      // Ignore unavailable browser storage.
    }
    setRecoveryDraft(null);
  };

  const keepLocalChanges = () => {
    if (!conflictNote) return;
    versionRef.current = conflictNote.content_version;
    setConflictNote(null);
    pendingRef.current = makeSnapshot();
    drainSaveQueue();
  };

  const useServerVersion = () => {
    if (!conflictNote) return;
    versionRef.current = conflictNote.content_version;
    setTitle(conflictNote.title);
    setCategory(conflictNote.category || '');
    setTagsText((conflictNote.tags || []).join(', '));
    setFolderId(conflictNote.folder_id == null ? '' : String(conflictNote.folder_id));
    setRelated({
      project_id: conflictNote.project_id == null ? '' : String(conflictNote.project_id),
      task_id: conflictNote.task_id == null ? '' : String(conflictNote.task_id),
      goal_id: conflictNote.goal_id == null ? '' : String(conflictNote.goal_id),
      subject_id: conflictNote.subject_id == null ? '' : String(conflictNote.subject_id),
    });
    editor?.commands.setContent(conflictNote.content || '');
    pendingRef.current = null;
    setConflictNote(null);
    setSaveState('saved');
    try {
      sessionStorage.removeItem(draftKey(userId, note.id));
    } catch {
      // Ignore unavailable browser storage.
    }
  };

  const toolbar = [
    ['Bold', Bold, () => editor?.chain().focus().toggleBold().run(), editor?.isActive('bold')],
    ['Italic', Italic, () => editor?.chain().focus().toggleItalic().run(), editor?.isActive('italic')],
    ['Underline', Underline, () => editor?.chain().focus().toggleUnderline().run(), editor?.isActive('underline')],
    ['Strikethrough', Strikethrough, () => editor?.chain().focus().toggleStrike().run(), editor?.isActive('strike')],
    ['Bullet list', List, () => editor?.chain().focus().toggleBulletList().run(), editor?.isActive('bulletList')],
    ['Numbered list', ListOrdered, () => editor?.chain().focus().toggleOrderedList().run(), editor?.isActive('orderedList')],
    ['Checklist', CheckSquare, () => editor?.chain().focus().toggleTaskList().run(), editor?.isActive('taskList')],
    ['Code block', Code, () => editor?.chain().focus().toggleCodeBlock().run(), editor?.isActive('codeBlock')],
    ['Undo', Undo2, () => editor?.chain().focus().undo().run(), false],
    ['Redo', Redo2, () => editor?.chain().focus().redo().run(), false],
  ];

  return (
    <section className="hv-note-writing" aria-label="Note editor">
      <div className="hv-note-writing__top">
        <label className="hv-sr-only" htmlFor={`note-title-${note.id}`}>Note title</label>
        <input
          id={`note-title-${note.id}`}
          className="hv-note-writing__title"
          value={title}
          maxLength={255}
          onChange={(event) => {
            setTitle(event.target.value);
            scheduleSave({ title: event.target.value });
          }}
          placeholder="Untitled note"
        />
        <span className={`hv-note-save-status is-${saveState}`} role="status" aria-live="polite">
          {saveState === 'saving' || saveState === 'unsaved' ? <LoaderCircle size={14} aria-hidden /> : null}
          {saveState === 'saved' ? 'Saved' : saveState === 'saving' ? 'Saving…' : saveState === 'unsaved' ? 'Unsaved changes' : saveState === 'conflict' ? 'Needs review' : 'Save failed'}
        </span>
      </div>
      <AdvancedOptions
        label="Organization & links"
        defaultOpen={false}
        summary={(() => {
          const count = (folderId ? 1 : 0)
            + (category.trim() ? 1 : 0)
            + (tagsText.trim() ? 1 : 0)
            + Object.values(related).filter(Boolean).length;
          return count > 0 ? `${count} set` : 'Folder, category, tags, links';
        })()}
      >
        <div className="hv-note-writing__organization">
          <Field label="Folder" as="select" value={folderId} onChange={(event) => { setFolderId(event.target.value); scheduleSave({ folderId: event.target.value }); }}>
            <option value="">No folder</option>
            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </Field>
          <Field label="Category" value={category} maxLength={60} placeholder="e.g. Work, Study" onChange={(event) => { setCategory(event.target.value); scheduleSave({ category: event.target.value }); }} />
          <Field label="Tags" value={tagsText} maxLength={500} placeholder="e.g. exam, ideas" onChange={(event) => { setTagsText(event.target.value); scheduleSave({ tagsText: event.target.value }); }} />
        </div>
        <div className="hv-note-writing__organization hv-note-writing__links">
          {[
            ['project_id', 'Project', 'projects', 'name'],
            ['task_id', 'Task', 'tasks', 'title'],
            ['goal_id', 'Goal', 'goals', 'title'],
            ['subject_id', 'Study subject', 'subjects', 'name'],
          ].map(([field, label, key, titleKey]) => (
            <Field
              key={field}
              label={`Linked ${label.toLowerCase()}`}
              as="select"
              value={related[field]}
              onChange={(event) => {
                const next = { ...related, [field]: event.target.value };
                setRelated(next);
                scheduleSave({ related: next });
              }}
            >
              <option value="">No {label.toLowerCase()}</option>
              {relatedOptions[key].map((item) => <option key={item.id} value={item.id}>{item[titleKey]}</option>)}
            </Field>
          ))}
        </div>
      </AdvancedOptions>
      {recoveryDraft && (
        <div className="hv-note-recovery" role="status">
          <span>A local draft was recovered from this session.</span>
          <Button size="sm" variant="secondary" onClick={restoreDraft}>Restore draft</Button>
          <Button size="sm" variant="ghost" onClick={discardDraft}>Discard</Button>
        </div>
      )}
      {conflictNote && (
        <div className="hv-note-conflict" role="alert">
          <p>This note changed on another session. Choose which version to keep.</p>
          <Button size="sm" variant="secondary" onClick={useServerVersion}>Use latest server version</Button>
          <Button size="sm" variant="primary" onClick={keepLocalChanges}>Keep my edits</Button>
        </div>
      )}
      <div className="hv-note-toolbar" role="toolbar" aria-label="Text formatting">
        <ToolbarButton label="Heading 1" active={editor?.isActive('heading', { level: 1 })} disabled={!editor} onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}><span className="hv-note-toolbar__heading">H1</span></ToolbarButton>
        <ToolbarButton label="Heading 2" active={editor?.isActive('heading', { level: 2 })} disabled={!editor} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}><span className="hv-note-toolbar__heading">H2</span></ToolbarButton>
        <span className="hv-note-toolbar__divider" />
        {toolbar.map(([label, Icon, onClick, active]) => (
          <ToolbarButton key={label} label={label} active={active} disabled={!editor} onClick={onClick}><Icon size={16} aria-hidden /></ToolbarButton>
        ))}
        <ToolbarButton
          label="Add or edit link"
          active={editor?.isActive('link')}
          disabled={!editor}
          onClick={() => {
            const previous = editor?.getAttributes('link').href || '';
            setLinkUrl(previous);
            setLinkError('');
            setLinkModalOpen(true);
          }}
        ><LinkIcon size={16} aria-hidden /></ToolbarButton>
      </div>
      <EditorContent editor={editor} />
      <p className="hv-note-writing__hint">Changes save automatically. Your draft is retained in this browser session if saving fails.</p>
      <Modal
        open={linkModalOpen}
        title="Add or edit link"
        onClose={() => setLinkModalOpen(false)}
        actions={(
          <>
            <Button onClick={() => setLinkModalOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                const trimmed = linkUrl.trim();
                if (!trimmed) {
                  editor?.chain().focus().extendMarkRange('link').unsetLink().run();
                  setLinkModalOpen(false);
                  return;
                }
                try {
                  const parsed = new URL(trimmed);
                  if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
                    setLinkError('Use an http://, https://, or mailto: URL.');
                    return;
                  }
                } catch {
                  setLinkError('Enter a valid URL (e.g. https://example.com).');
                  return;
                }
                editor?.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
                setLinkModalOpen(false);
              }}
            >
              {linkUrl.trim() ? 'Apply link' : 'Remove link'}
            </Button>
          </>
        )}
      >
        <Field
          label="URL"
          type="url"
          placeholder="https://example.com"
          value={linkUrl}
          error={linkError}
          onChange={(event) => {
            setLinkUrl(event.target.value);
            if (linkError) setLinkError('');
          }}
          hint="Leave blank to remove an existing link."
        />
      </Modal>
    </section>
  );
}

export default function Notes() {
  const { profile } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const userId = String(profile.user.id);
  const [notes, setNotes] = useState(null);
  const [folders, setFolders] = useState([]);
  const [selectedId, setSelectedId] = useState(searchParams.get('note'));
  const [selectedNote, setSelectedNote] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [folderFilter, setFolderFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [filterOptions, setFilterOptions] = useState({ categories: [], tags: [] });
  const [error, setError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [confirmFolderDelete, setConfirmFolderDelete] = useState(null);
  const [folderModal, setFolderModal] = useState(null);
  const [folderName, setFolderName] = useState('');
  const [folderError, setFolderError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadNotes = useCallback(async () => {
    setError(null);
    try {
      const archived = filter === 'archived' ? 'true' : 'false';
      const params = new URLSearchParams({ archived });
      if (search.trim()) params.set('q', search.trim());
      if (filter === 'pinned') params.set('pinned', 'true');
      if (filter === 'favorites') params.set('favorite', 'true');
      if (folderFilter) params.set('folder_id', folderFilter);
      if (categoryFilter) params.set('category', categoryFilter);
      if (tagFilter) params.set('tag', tagFilter);
      const [noteData, folderData, optionsData] = await Promise.all([
        api.get(`/notes?${params}`),
        api.get('/notes/folders'),
        api.get('/notes/filters'),
      ]);
      setNotes(noteData.notes);
      setFolders(folderData.folders);
      setFilterOptions(optionsData);
    } catch (err) {
      setError(err);
    }
  }, [categoryFilter, filter, folderFilter, search, tagFilter]);

  useEffect(() => {
    const timer = setTimeout(loadNotes, 200);
    return () => clearTimeout(timer);
  }, [loadNotes]);

  useEffect(() => {
    if (!selectedId) {
      setSelectedNote(null);
      return;
    }
    let active = true;
    api.get(`/notes/${selectedId}`)
      .then(({ note }) => {
        if (active) setSelectedNote(note);
      })
      .catch((err) => {
        if (active) {
          setSelectedNote(null);
          setSelectedId(null);
          setSearchParams({});
          toast.error(err.message);
        }
      });
    return () => { active = false; };
  }, [selectedId, setSearchParams, toast]);

  const selectNote = (noteId) => {
    setSelectedId(String(noteId));
    setSearchParams({ note: String(noteId) });
  };

  const createNote = async () => {
    setBusy(true);
    try {
      const { note } = await api.post('/notes', { title: 'Untitled', content: '' });
      await loadNotes();
      selectNote(note.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const updateNoteInState = useCallback((updated) => {
    setSelectedNote(updated);
    setNotes((current) => current?.map((note) => String(note.id) === String(updated.id) ? { ...note, ...updated } : note) ?? current);
  }, []);

  const updateState = async (note, state) => {
    try {
      const { note: updated } = await api.patch(`/notes/${note.id}/state`, state);
      updateNoteInState(updated);
      await loadNotes();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const duplicateNote = async (note) => {
    try {
      const { note: duplicated } = await api.post(`/notes/${note.id}/duplicate`);
      await loadNotes();
      selectNote(duplicated.id);
      toast.success('Note duplicated.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const deleteNote = async () => {
    if (!confirmDelete) return;
    try {
      await api.delete(`/notes/${confirmDelete.id}`);
      if (String(selectedId) === String(confirmDelete.id)) {
        setSelectedId(null);
        setSelectedNote(null);
        setSearchParams({});
      }
      setConfirmDelete(null);
      await loadNotes();
      toast.success('Note deleted.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const createFolder = () => {
    setFolderName('');
    setFolderError('');
    setFolderModal({ mode: 'create', folder: null });
  };

  const renameFolder = (folder) => {
    setFolderName(folder.name);
    setFolderError('');
    setFolderModal({ mode: 'rename', folder });
  };

  const submitFolderModal = async (event) => {
    event?.preventDefault();
    const trimmed = folderName.trim();
    if (!trimmed) {
      setFolderError('Enter a folder name.');
      return;
    }
    if (folderModal?.mode === 'rename' && trimmed === folderModal.folder.name) {
      setFolderModal(null);
      return;
    }
    setBusy(true);
    try {
      if (folderModal?.mode === 'rename') {
        await api.patch(`/notes/folders/${folderModal.folder.id}`, { name: trimmed });
        toast.success('Folder renamed.');
      } else {
        await api.post('/notes/folders', { name: trimmed });
        toast.success('Folder created.');
      }
      setFolderModal(null);
      await loadNotes();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteFolder = async () => {
    if (!confirmFolderDelete) return;
    try {
      await api.delete(`/notes/folders/${confirmFolderDelete.id}`);
      setConfirmFolderDelete(null);
      setFolderFilter('');
      await loadNotes();
      toast.success('Folder deleted. Notes were kept and moved to All folders.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const selectedIsInList = useMemo(
    () => notes?.some((note) => String(note.id) === String(selectedId)),
    [notes, selectedId]
  );

  return (
    <div className="hv-notes-page">
      <div className="hv-page-head hv-notes-head">
        <div>
          <h1 className="hv-display">Notes &amp; Knowledge</h1>
          <p>Capture ideas, organize knowledge, and keep your work connected.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={createNote} loading={busy}>New note</Button>
      </div>

      <HintBanner
        id="notes-intro"
        title="Safe autosave and linked context"
        text="Drafts save automatically while you write. Pin important notes to keep them handy, or link a note to a task, project, goal, or exam."
      />

      {error ? (
        <div className="hv-notes-workspace"><EmptyState title="Couldn't load your notes" text={error.message} action={<Button variant="primary" onClick={loadNotes}>Try again</Button>} /></div>
      ) : !notes ? (
        <div className="hv-notes-layout"><Skeleton height={420} /><Skeleton height={420} /></div>
      ) : (
        <div className="hv-notes-layout">
          <aside className="hv-notes-browser" aria-label="Note browser">
            <div className="hv-notes-browser__search">
              <Search size={16} aria-hidden />
              <label className="hv-sr-only" htmlFor="note-search">Search notes</label>
              <input id="note-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search notes…" />
              {search && <button className="hv-note-clear" type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={15} /></button>}
            </div>
            <div className="hv-notes-browser__filters" aria-label="Note filters">
              {[
                ['all', 'All notes'],
                ['pinned', 'Pinned'],
                ['favorites', 'Favorites'],
                ['archived', 'Archived'],
              ].map(([value, label]) => (
                <button key={value} type="button" className={`hv-note-filter ${filter === value ? 'is-active' : ''}`} onClick={() => setFilter(value)}>{label}</button>
              ))}
            </div>
            <div className="hv-notes-browser__select-filters">
              <label>
                <span className="hv-sr-only">Filter by category</span>
                <select aria-label="Filter by category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                  <option value="">All categories</option>
                  {filterOptions.categories.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              <label>
                <span className="hv-sr-only">Filter by tag</span>
                <select aria-label="Filter by tag" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                  <option value="">All tags</option>
                  {filterOptions.tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
                </select>
              </label>
            </div>
            <div className="hv-notes-browser__folder-head">
              <span>Folders</span>
              <button type="button" onClick={createFolder} aria-label="Create folder"><Plus size={16} /></button>
            </div>
            <button type="button" className={`hv-note-folder ${!folderFilter ? 'is-active' : ''}`} onClick={() => setFolderFilter('')}>All folders</button>
            {folders.map((folder) => (
              <div key={folder.id} className="hv-note-folder-row">
                <button
                  type="button"
                  className={`hv-note-folder ${folderFilter === String(folder.id) ? 'is-active' : ''}`}
                  onClick={() => setFolderFilter(folderFilter === String(folder.id) ? '' : String(folder.id))}
                >
                  <span className="hv-note-folder__dot" style={{ backgroundColor: folder.color || 'var(--primary)' }} />
                  <span>{folder.name}</span><span className="hv-muted">{folder.note_count}</span>
                </button>
                <button type="button" className="hv-note-folder-action" aria-label={`Rename ${folder.name}`} onClick={() => renameFolder(folder)}><Pencil size={14} /></button>
                <button type="button" className="hv-note-folder-action" aria-label={`Delete ${folder.name}`} onClick={() => setConfirmFolderDelete(folder)}><Trash2 size={14} /></button>
              </div>
            ))}
            <div className="hv-note-list" aria-label="Notes">
              {notes.length ? notes.map((note) => (
                <button
                  type="button"
                  key={note.id}
                  className={`hv-note-list-item ${String(selectedId) === String(note.id) ? 'is-selected' : ''}`}
                  onClick={() => selectNote(note.id)}
                >
                  <span className="hv-note-list-item__title">
                    {note.pinned && <Pin size={13} aria-label="Pinned" />}
                    {note.favorite && <Heart size={13} aria-label="Favorite" />}
                    <strong>{note.title}</strong>
                  </span>
                  <span className="hv-note-list-item__preview">{plainText(note.content).trim() || 'No content yet'}</span>
                  <span className="hv-note-list-item__meta">{note.category || note.folder_name || 'Note'} · {new Date(note.updated_at).toLocaleDateString()}</span>
                </button>
              )) : <p className="hv-notes-browser__empty">{search ? 'No matching notes.' : 'No notes here yet.'}</p>}
            </div>
          </aside>

          <main className="hv-notes-workspace">
            {!selectedNote ? (
              <EmptyState
                title="Your ideas, in one place"
                text="Choose a note to continue writing, or start a fresh note."
                action={<Button variant="primary" icon={Plus} onClick={createNote}>Create a note</Button>}
              />
            ) : (
              <>
                {!selectedIsInList && selectedNote.archived && <div className="hv-note-archived-banner"><Archive size={16} /> Archived note</div>}
                <div className="hv-note-workspace-actions">
                  <div className="hv-note-workspace-actions__state">
                    <Button size="sm" variant="ghost" icon={Pin} aria-pressed={selectedNote.pinned} onClick={() => updateState(selectedNote, { pinned: !selectedNote.pinned })}>{selectedNote.pinned ? 'Unpin' : 'Pin'}</Button>
                    <Button size="sm" variant="ghost" icon={Heart} aria-pressed={selectedNote.favorite} onClick={() => updateState(selectedNote, { favorite: !selectedNote.favorite })}>{selectedNote.favorite ? 'Unfavorite' : 'Favorite'}</Button>
                    <Button size="sm" variant="ghost" icon={Archive} onClick={() => updateState(selectedNote, { archived: !selectedNote.archived })}>{selectedNote.archived ? 'Restore' : 'Archive'}</Button>
                  </div>
                  <div className="hv-note-workspace-actions__more">
                    <Button size="sm" variant="ghost" icon={Copy} onClick={() => duplicateNote(selectedNote)}>Duplicate</Button>
                    <Button size="sm" variant="ghost" icon={X} aria-label="Delete note" onClick={() => setConfirmDelete(selectedNote)} />
                  </div>
                </div>
                {selectedNote.category && <div style={{ marginBottom: 'var(--s-2)' }}><Badge>{selectedNote.category}</Badge></div>}
                <NoteEditor
                  key={selectedNote.id}
                  note={selectedNote}
                  userId={userId}
                  onSaved={updateNoteInState}
                  onConflict={updateNoteInState}
                />
              </>
            )}
          </main>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete note?"
        message={`“${confirmDelete?.title || ''}” will be permanently deleted.`}
        confirmLabel="Delete note"
        danger
        onCancel={() => setConfirmDelete(null)}
        onConfirm={deleteNote}
      />
      <ConfirmDialog
        open={Boolean(confirmFolderDelete)}
        title="Delete folder?"
        message={`Notes in “${confirmFolderDelete?.name || ''}” will be kept and moved to All folders.`}
        confirmLabel="Delete folder"
        danger
        onCancel={() => setConfirmFolderDelete(null)}
        onConfirm={deleteFolder}
      />
      <Modal
        open={Boolean(folderModal)}
        title={folderModal?.mode === 'rename' ? 'Rename folder' : 'Create folder'}
        onClose={() => setFolderModal(null)}
        actions={(
          <>
            <Button onClick={() => setFolderModal(null)} disabled={busy}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={submitFolderModal}>
              {folderModal?.mode === 'rename' ? 'Save name' : 'Create folder'}
            </Button>
          </>
        )}
      >
        <form onSubmit={submitFolderModal}>
          <Field
            label="Folder name"
            maxLength={80}
            value={folderName}
            error={folderError}
            onChange={(event) => {
              setFolderName(event.target.value);
              if (folderError) setFolderError('');
            }}
          />
        </form>
      </Modal>
    </div>
  );
}
