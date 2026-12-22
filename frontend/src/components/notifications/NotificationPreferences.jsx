import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Field from '../ui/Field';
import Skeleton from '../ui/Skeleton';

export const NOTIFICATION_CATEGORIES = [
  ['task', 'Tasks'],
  ['event', 'Events'],
  ['exam', 'Exams'],
  ['goal', 'Goals'],
  ['habit', 'Habits'],
  ['project', 'Projects'],
  ['focus', 'Focus sessions'],
  ['general', 'General'],
];

export default function NotificationPreferences() {
  const toast = useToast();
  const [preferences, setPreferences] = useState(null);
  const [timezone, setTimezone] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await api.get('/notifications/preferences');
      setPreferences(result.preferences);
      setTimezone(result.timezone);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const result = await api.patch('/notifications/preferences', {
        categories: preferences.categories,
        push_notifications_enabled: preferences.push_notifications_enabled,
        quiet_hours: {
          enabled: preferences.quiet_hours.enabled,
          start: preferences.quiet_hours.start,
          end: preferences.quiet_hours.end,
        },
      });
      setPreferences(result.preferences);
      setTimezone(result.timezone);
      toast.success('Notification preferences saved.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (error) {
    return (
      <Card>
        <CardBody>
          <EmptyState icon={AlertTriangle} title="Couldn't load notification preferences" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
        </CardBody>
      </Card>
    );
  }
  if (!preferences) return <Card><CardBody><Skeleton height={280} /></CardBody></Card>;

  return (
    <Card id="notifications">
      <CardHeader><h2>Notifications & reminders</h2></CardHeader>
      <CardBody>
        <form className="hv-notification-preferences" onSubmit={save}>
          <p className="hv-muted">Choose which in-app reminders you receive. Quiet hours use your account timezone ({timezone}).</p>
          <div className="hv-notification-preferences__categories">
            {NOTIFICATION_CATEGORIES.map(([key, label]) => (
              <label key={key} className="hv-row">
                <span className="hv-row__main"><strong>{label}</strong></span>
                <span className="hv-switch">
                  <input
                    type="checkbox"
                    checked={preferences.categories[key] !== false}
                    onChange={(event) => setPreferences((current) => ({
                      ...current,
                      categories: { ...current.categories, [key]: event.target.checked },
                    }))}
                    aria-label={`${label} notifications`}
                  />
                  <span />
                </span>
              </label>
            ))}
          </div>
          <label className="hv-row">
            <span className="hv-row__main">
              <strong>Browser push</strong>
              <span className="hv-muted">Optional; in-app notifications remain available.</span>
            </span>
            <span className="hv-switch">
              <input
                type="checkbox"
                checked={preferences.push_notifications_enabled}
                onChange={(event) => setPreferences((current) => ({ ...current, push_notifications_enabled: event.target.checked }))}
                aria-label="Browser push notifications"
              />
              <span />
            </span>
          </label>
          <label className="hv-row">
            <span className="hv-row__main">
              <strong>Quiet hours</strong>
              <span className="hv-muted">Hold reminders until quiet hours end.</span>
            </span>
            <span className="hv-switch">
              <input
                type="checkbox"
                checked={preferences.quiet_hours.enabled}
                onChange={(event) => setPreferences((current) => ({
                  ...current,
                  quiet_hours: {
                    ...current.quiet_hours,
                    enabled: event.target.checked,
                    start: event.target.checked ? current.quiet_hours.start || '22:00' : current.quiet_hours.start,
                    end: event.target.checked ? current.quiet_hours.end || '08:00' : current.quiet_hours.end,
                  },
                }))}
                aria-label="Enable quiet hours"
              />
              <span />
            </span>
          </label>
          {preferences.quiet_hours.enabled && (
            <div className="hv-form-grid">
              <Field
                label="Quiet hours start"
                type="time"
                value={preferences.quiet_hours.start || '22:00'}
                onChange={(event) => setPreferences((current) => ({
                  ...current,
                  quiet_hours: { ...current.quiet_hours, start: event.target.value },
                }))}
                required
              />
              <Field
                label="Quiet hours end"
                type="time"
                value={preferences.quiet_hours.end || '08:00'}
                onChange={(event) => setPreferences((current) => ({
                  ...current,
                  quiet_hours: { ...current.quiet_hours, end: event.target.value },
                }))}
                required
              />
            </div>
          )}
          <div className="hv-notification-preferences__actions">
            <Button type="submit" variant="primary" loading={saving}>Save notification preferences</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
