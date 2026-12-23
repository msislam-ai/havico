import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import Button from './ui/Button';
import Field from './ui/Field';
import Modal from './ui/Modal';
import './GlobalSearch.css';

export default function GlobalSearch({ open, onClose, onOpen }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const close = useCallback(() => {
    setText('');
    setResult(null);
    setError(null);
    setActiveIndex(0);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const term = text.trim();
    if (term.length < 2) {
      setResult(null);
      setError(null);
      setLoading(false);
      return undefined;
    }
    setResult(null);
    setError(null);
    setLoading(true);
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get(`/search?q=${encodeURIComponent(term)}`);
        if (active) {
          setResult(response);
          setError(null);
          setActiveIndex(0);
        }
      } catch (requestError) {
        if (active) setError(requestError);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, text]);

  const items = useMemo(
    () => (result?.groups || []).flatMap((group) => group.items.map((item) => ({
      ...item,
      group: group.label,
      resultId: `hv-global-search-result-${group.key}-${item.id}`,
    }))),
    [result]
  );

  const openItem = (item) => {
    navigate(item.href);
    close();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'ArrowDown' && items.length) {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % items.length);
    } else if (event.key === 'ArrowUp' && items.length) {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + items.length) % items.length);
    } else if (event.key === 'Enter' && items[activeIndex]) {
      event.preventDefault();
      openItem(items[activeIndex]);
    }
  };

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || '');

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        icon={SearchIcon}
        className="hv-global-search-trigger"
        onClick={onOpen}
        aria-label="Search Havico"
      >
        <span>Search</span><kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </Button>
      <Modal open={open} title="Search Havico" onClose={close} className="hv-global-search">
        <Field
          label="Search tasks, notes, projects and more"
          value={text}
          autoFocus
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type at least 2 characters"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls="hv-global-search-results"
          aria-activedescendant={items[activeIndex]?.resultId}
        />
        <div className="hv-global-search__body" id="hv-global-search-results" role="listbox" aria-label="Search results">
          {loading && <p className="hv-global-search__message" role="status">Searching…</p>}
          {error && <p className="hv-global-search__message is-error" role="alert">{error.message}</p>}
          {!loading && !error && text.trim().length < 2 && <p className="hv-global-search__message">Search your tasks, projects, goals, notes, habits, events, exams and study subjects.</p>}
          {!loading && !error && text.trim().length >= 2 && items.length === 0 && <p className="hv-global-search__message">No matching records found.</p>}
          {result?.groups?.map((group) => (
            <section className="hv-global-search__group" key={group.key} role="group" aria-label={group.label}>
              <h3>{group.label}</h3>
              {group.items.map((item) => {
                const index = items.findIndex((entry) => entry.group === group.label && entry.id === item.id);
                return (
                  <button
                    className={`hv-global-search__result ${activeIndex === index ? 'is-active' : ''}`}
                    key={`${group.key}-${item.id}`}
                    type="button"
                    role="option"
                    id={`hv-global-search-result-${group.key}-${item.id}`}
                    aria-selected={activeIndex === index}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => openItem(item)}
                  >
                    <span>{item.title}</span><small>{item.detail || group.label}</small>
                  </button>
                );
              })}
            </section>
          ))}
        </div>
        <div className="hv-global-search__help"><span>↑↓ Navigate</span><span>Enter Open</span><span>Esc Close</span></div>
      </Modal>
    </>
  );
}
