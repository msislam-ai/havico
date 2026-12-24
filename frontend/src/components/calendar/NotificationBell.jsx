import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, ExternalLink } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { listenForForegroundPush } from '../../services/pushNotifications';
import Dropdown from '../ui/Dropdown';

function internalLink(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : '/calendar';
}

export default function NotificationBell() {
  const { profile } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [data, setData] = useState({ notifications: [], unread_count: 0 });
  const [error, setError] = useState('');
  const previousIds = useRef(new Set());
  const initialized = useRef(false);
  const requestIdRef = useRef(0);
  const userId = profile?.user?.id;

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    try {
      const next = await api.get('/notifications?limit=10');
      if (requestId !== requestIdRef.current) return;
      const unread = next.notifications.filter((item) => !item.read_at);
      if (initialized.current) {
        const newUnread = unread.filter((item) => !previousIds.current.has(item.id));
        if (newUnread.length) toast.info(newUnread[0].title);
      }
      previousIds.current = new Set(unread.map((item) => item.id));
      initialized.current = true;
      setData(next);
      setError('');
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err.message);
    }
  }, [toast]);

  useEffect(() => {
    previousIds.current.clear();
    initialized.current = false;
    setData({ notifications: [], unread_count: 0 });
    setError('');
    load();
    const timer = window.setInterval(() => load({ silent: true }), 30_000);
    const stopData = subscribeDataChange(['/notifications', '/events', '/schedules'], () => load({ silent: true }));
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      window.clearInterval(timer);
      stopData();
      stopFocus();
    };
  }, [userId, load]);

  useEffect(() => {
    let active = true;
    let unsubscribe;
    listenForForegroundPush(() => load())
      .then((stop) => {
        if (active) unsubscribe = stop;
        else stop();
      })
      .catch((err) => {
        if (active && err.message !== 'Push reminders are not configured for this Havico deployment.') {
          setError(err.message);
        }
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [load]);

  const markAllRead = async (close) => {
    try {
      await api.patch('/notifications/read-all');
      setData((current) => ({
        ...current,
        unread_count: 0,
        notifications: current.notifications.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() })),
      }));
      previousIds.current.clear();
      close();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openNotification = async (item, close) => {
    try {
      if (!item.read_at) await api.patch(`/notifications/${item.id}/read`);
      setData((current) => ({
        ...current,
        unread_count: Math.max(0, current.unread_count - (item.read_at ? 0 : 1)),
        notifications: current.notifications.map((row) =>
          row.id === item.id ? { ...row, read_at: row.read_at || new Date().toISOString() } : row
        ),
      }));
      close();
      navigate(internalLink(item.link));
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <Dropdown
      trigger={({ toggle, open }) => (
        <button
          className="hv-btn hv-btn--ghost hv-btn--icon hv-notification-bell"
          onClick={toggle}
          aria-label={`Notifications${data.unread_count ? `, ${data.unread_count} unread` : ''}`}
          aria-haspopup="menu"
          aria-expanded={open}
          title="Notifications"
        >
          <Bell size={18} aria-hidden />
          {data.unread_count > 0 && <span className="hv-notification-bell__count">{data.unread_count > 99 ? '99+' : data.unread_count}</span>}
        </button>
      )}
    >
      {(close) => (
        <div className="hv-notifications" aria-label="Notifications">
          <div className="hv-notifications__head">
            <strong>Notifications</strong>
            {data.unread_count > 0 && (
              <button className="hv-notifications__read" onClick={() => markAllRead(close)}>
                <CheckCheck size={14} aria-hidden /> Mark all read
              </button>
            )}
          </div>
          <Link className="hv-notifications__all" to="/notifications" onClick={close}>
            View all notifications <ExternalLink size={13} aria-hidden />
          </Link>
          {error && <p className="hv-notifications__error" role="status">{error}</p>}
          {data.notifications.length === 0 ? (
            <p className="hv-notifications__empty">No notifications yet.</p>
          ) : (
            <ul className="hv-notifications__list">
              {data.notifications.map((item) => (
                <li key={item.id}>
                  <button
                    className={`hv-notifications__item ${item.read_at ? '' : 'is-unread'}`}
                    role="menuitem"
                    onClick={() => openNotification(item, close)}
                  >
                    <span className="hv-notifications__title">{item.title}</span>
                    <span className="hv-notifications__body">{item.body}</span>
                    <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: profile.user.timezone,
                    })}</time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Dropdown>
  );
}
