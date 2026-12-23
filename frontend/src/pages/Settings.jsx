import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowDown, ArrowUp, AlertTriangle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { applyTheme } from '../utils/theme';
import { resetAllHints } from '../utils/hints';
import { CURRENCIES, WIDGETS } from '../config/navigation';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Section from '../components/ui/Section';
import Skeleton from '../components/ui/Skeleton';
import { timeZones } from './Onboarding';
import NotificationPreferences from '../components/notifications/NotificationPreferences';

const intField = (label, key, min, max) => ({ label, key, min, max });
const NUMBER_FIELDS = [
  intField('Daily focus target (min)', 'daily_focus_target_min', 5, 1440),
  intField('Focus session (min)', 'pomodoro_focus_min', 1, 180),
  intField('Short break (min)', 'short_break_min', 1, 60),
  intField('Long break (min)', 'long_break_min', 1, 120),
  intField('Long break every (sessions)', 'long_break_every', 2, 10),
];
const STUDY_NUMBER_FIELDS = [
  intField('Daily study target (min)', 'daily_study_target_min', 5, 1440),
  intField('Weekly study target (min)', 'weekly_study_target_min', 15, 10080),
];
const ALL_NUMBER_FIELDS = [...NUMBER_FIELDS, ...STUDY_NUMBER_FIELDS];

function WidgetSettings() {
  const toast = useToast();
  const [widgets, setWidgets] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setWidgets((await api.get('/users/me/widgets')).widgets);
    } catch (err) {
      setError(err);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const persist = async (next) => {
    const previous = widgets;
    const normalised = next.map((w, position) => ({ ...w, position }));
    setWidgets(normalised); // optimistic
    setBusy(true);
    try {
      const res = await api.put('/users/me/widgets', {
        widgets: normalised.map(({ widget_key, visible, position }) => ({ widget_key, visible, position })),
      });
      setWidgets(res.widgets);
    } catch (err) {
      setWidgets(previous);
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key) => persist(widgets.map((w) => (w.widget_key === key ? { ...w, visible: !w.visible } : w)));
  const move = (index, dir) => {
    const next = [...widgets];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j], next[index]];
    persist(next);
  };

  if (error) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="Couldn't load widgets"
        text={error.message}
        action={<Button variant="primary" onClick={load}>Try again</Button>}
      />
    );
  }
  if (!widgets) return <Skeleton height={120} />;

  return (
    <div>
      {widgets.map((w, i) => (
        <div key={w.widget_key} className="hv-row">
          <div className="hv-row__main">
            <strong>{WIDGETS[w.widget_key].label}</strong>
            <span className="hv-muted">{WIDGETS[w.widget_key].module}</span>
          </div>
          <div className="hv-row__actions">
            <Button variant="ghost" size="sm" iconOnly disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${WIDGETS[w.widget_key].label} up`}>
              <ArrowUp size={16} aria-hidden />
            </Button>
            <Button variant="ghost" size="sm" iconOnly disabled={busy || i === widgets.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${WIDGETS[w.widget_key].label} down`}>
              <ArrowDown size={16} aria-hidden />
            </Button>
            <label className="hv-switch">
              <input type="checkbox" checked={w.visible} disabled={busy} onChange={() => toggle(w.widget_key)} aria-label={`Show ${WIDGETS[w.widget_key].label}`} />
              <span />
            </label>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Settings() {
  const { profile, applyProfile } = useAuth();
  const toast = useToast();
  const { hash } = useLocation();
  const { user, preferences } = profile;

  const [form, setForm] = useState({
    theme: user.theme,
    timezone: user.timezone,
    currency: preferences.currency,
    week_starts_on: preferences.week_starts_on,
    date_format: preferences.date_format || 'locale',
    time_format: preferences.time_format || '12h',
    sound_enabled: !!preferences.sound_enabled,
    ...Object.fromEntries(ALL_NUMBER_FIELDS.map((f) => [f.key, preferences[f.key]])),
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);

  const save = async (e) => {
    e.preventDefault();
    const errs = {};
    for (const f of ALL_NUMBER_FIELDS) {
      const n = Number(form[f.key]);
      if (!Number.isInteger(n) || n < f.min || n > f.max) errs[f.key] = `Enter a whole number from ${f.min} to ${f.max}`;
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    try {
      await api.patch('/users/me', { theme: form.theme, timezone: form.timezone });
      applyProfile(
        await api.patch('/users/me/preferences', {
          currency: form.currency,
          week_starts_on: Number(form.week_starts_on),
          date_format: form.date_format,
          time_format: form.time_format,
          sound_enabled: form.sound_enabled,
          ...Object.fromEntries(ALL_NUMBER_FIELDS.map((f) => [f.key, Number(form[f.key])])),
        })
      );
      toast.success('Settings saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Settings</h1>
          <p>Appearance, regional options, notification preferences, focus defaults and your dashboard.</p>
        </div>
      </div>

      <div className="hv-settings">
        <form onSubmit={save} noValidate className="hv-settings__form">
          <Section title="Appearance & region" ruled>
            <div className="hv-form-grid">
              <Field
                label="Theme"
                as="select"
                value={form.theme}
                onChange={(e) => {
                  set({ theme: e.target.value });
                  applyTheme(e.target.value);
                }}
              >
                <option value="system">Match my device</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </Field>
              <Field label="Currency" as="select" value={form.currency} onChange={(e) => set({ currency: e.target.value })}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Field>
              <Field label="Time zone" as="select" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })}>
                {[...new Set([form.timezone, ...timeZones()])].map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </Field>
              <Field label="Week starts on" as="select" value={form.week_starts_on} onChange={(e) => set({ week_starts_on: e.target.value })}>
                <option value={6}>Saturday</option>
                <option value={0}>Sunday</option>
                <option value={1}>Monday</option>
              </Field>
              <Field label="Date format" as="select" value={form.date_format} onChange={(e) => set({ date_format: e.target.value })}>
                <option value="locale">Use browser locale</option>
                <option value="dmy">DD/MM/YYYY</option>
                <option value="mdy">MM/DD/YYYY</option>
                <option value="ymd">YYYY-MM-DD</option>
              </Field>
              <Field label="Time format" as="select" value={form.time_format} onChange={(e) => set({ time_format: e.target.value })}>
                <option value="12h">12-hour</option>
                <option value="24h">24-hour</option>
              </Field>
            </div>
          </Section>

          <Section title="Focus defaults" ruled>
            <div className="hv-form-grid">
              {NUMBER_FIELDS.map((f) => (
                <Field
                  key={f.key}
                  label={f.label}
                  type="number"
                  min={f.min}
                  max={f.max}
                  value={form[f.key]}
                  onChange={(e) => set({ [f.key]: e.target.value })}
                  error={errors[f.key]}
                />
              ))}
            </div>
            <div className="hv-row hv-settings__switch-row">
              <div className="hv-row__main">
                <strong>Completion sound</strong>
                <span className="hv-muted">Play a sound when a focus session ends.</span>
              </div>
              <label className="hv-switch">
                <input
                  type="checkbox"
                  checked={form.sound_enabled}
                  onChange={(e) => set({ sound_enabled: e.target.checked })}
                  aria-label="Completion sound"
                />
                <span />
              </label>
            </div>
          </Section>

          <Section
            title="Study targets"
            subtitle="Set the daily and weekly study goals used by your Study dashboard."
            ruled
          >
            <div className="hv-form-grid">
              {STUDY_NUMBER_FIELDS.map((f) => (
                <Field
                  key={f.key}
                  label={f.label}
                  type="number"
                  min={f.min}
                  max={f.max}
                  value={form[f.key]}
                  onChange={(e) => set({ [f.key]: e.target.value })}
                  error={errors[f.key]}
                />
              ))}
            </div>
          </Section>

          <div className="hv-settings__actions hv-settings__actions--end">
            <Button type="submit" variant="primary" loading={saving}>Save settings</Button>
          </div>
        </form>

        <NotificationPreferences />

        <Section
          id="dashboard"
          title="Dashboard widgets"
          subtitle="Show, hide and reorder your dashboard widgets. Changes save instantly."
          ruled
        >
          <WidgetSettings />
        </Section>

        <Section
          id="guidance"
          title="Tips & guidance"
          subtitle="Show dismissed first-use tips again across your workspace."
          ruled
        >
          <div className="hv-row">
            <div className="hv-row__main">
              <strong>First-use tips</strong>
              <span className="hv-muted">Restore any helpful banners you previously dismissed.</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                resetAllHints();
                toast.success('First-use tips restored. They will appear as you visit each page.');
              }}
            >
              Restore tips
            </Button>
          </div>
        </Section>
      </div>
    </>
  );
}
