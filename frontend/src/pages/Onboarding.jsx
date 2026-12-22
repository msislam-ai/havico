import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Field from '../components/ui/Field';
import Logo from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { applyTheme } from '../utils/theme';
import { ONBOARDING_CATEGORIES } from '../config/navigation';

const INTERESTS = ['Fitness', 'Reading', 'Coding', 'Learning', 'Writing', 'Design', 'Music', 'Business', 'Travel', 'Gaming', 'Health', 'Finance'];

export const timeZones = () => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
};

export default function Onboarding() {
  const { profile, applyProfile } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const detectedTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);

  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    full_name: profile.user.full_name || '',
    photo_url: profile.user.photo_url || '',
    timezone: profile.user.timezone !== 'UTC' ? profile.user.timezone : detectedTz,
    theme: profile.user.theme || 'system',
    primary_category: profile.user.primary_category || 'general',
    interests: [],
    daily_focus_target_min: 120,
    week_starts_on: 6,
  });
  const [errors, setErrors] = useState({});
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const validateStep = () => {
    const e = {};
    if (step === 0) {
      if (!form.full_name.trim()) e.full_name = 'Enter your name';
      if (form.photo_url && !/^https?:\/\/\S+$/i.test(form.photo_url.trim())) e.photo_url = 'Enter a full http(s) image URL, or leave blank';
    }
    if (step === 2) {
      const n = Number(form.daily_focus_target_min);
      if (!Number.isInteger(n) || n < 5 || n > 1440) e.daily_focus_target_min = 'Enter a number of minutes between 5 and 1440';
    }
    setErrors(e);
    return !Object.keys(e).length;
  };

  const next = () => validateStep() && setStep((s) => s + 1);

  const finish = async (skipOptional = false) => {
    if (!skipOptional && !validateStep()) return;
    const finalForm = skipOptional
      ? { ...form, interests: [], daily_focus_target_min: 120, week_starts_on: 6 }
      : form;
    setSaving(true);
    try {
      const data = await api.post('/users/me/onboarding', {
        ...finalForm,
        full_name: finalForm.full_name.trim(),
        photo_url: finalForm.photo_url.trim() || null,
        daily_focus_target_min: Number(finalForm.daily_focus_target_min),
      });
      applyProfile(data);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleInterest = (i) =>
    set({ interests: form.interests.includes(i) ? form.interests.filter((x) => x !== i) : [...form.interests, i] });

  return (
    <div className="hv-onboard">
      <Card className="hv-onboard__card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: 17 }}>
          <Logo /> Havico
        </div>
        <div className="hv-steps" aria-label={`Step ${step + 1} of 3`}>
          {[0, 1, 2].map((i) => (
            <i key={i} className={i <= step ? 'on' : ''} />
          ))}
        </div>

        {step === 0 && (
          <>
            <div>
              <h1>Let's set you up</h1>
              <p className="hv-muted" style={{ marginTop: 6 }}>The basics, so Havico feels like yours.</p>
            </div>
            <div className="hv-form-grid">
              <Field className="full" label="Full name" value={form.full_name} onChange={(e) => set({ full_name: e.target.value })} error={errors.full_name} />
              <Field className="full" label="Profile image URL (optional)" placeholder="https://…" value={form.photo_url} onChange={(e) => set({ photo_url: e.target.value })} error={errors.photo_url} hint="Havico doesn't store uploads yet, so paste a link to an image." />
              <Field label="Time zone" as="select" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })}>
                {timeZones().map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </Field>
              <Field
                label="Theme"
                as="select"
                value={form.theme}
                onChange={(e) => {
                  set({ theme: e.target.value });
                  applyTheme(e.target.value); // live preview
                }}
              >
                <option value="system">Match my device</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </Field>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div>
              <h1>What will you use Havico for most?</h1>
              <p className="hv-muted" style={{ marginTop: 6 }}>This only tunes your default dashboard. Every feature stays available.</p>
            </div>
            <div className="hv-choice-grid" role="group" aria-label="Primary purpose">
              {ONBOARDING_CATEGORIES.map((c) => (
                <button key={c.value} type="button" className="hv-choice" aria-pressed={form.primary_category === c.value} onClick={() => set({ primary_category: c.value })}>
                  <strong>{c.label}</strong>
                  <small>{c.hint}</small>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <h1>Your interests and routine</h1>
              <p className="hv-muted" style={{ marginTop: 6 }}>You can change all of this later in Settings.</p>
            </div>
            <div>
              <div className="hv-field__label" style={{ marginBottom: 8 }}>Interests</div>
              <div className="hv-chips" role="group" aria-label="Interests">
                {INTERESTS.map((i) => (
                  <button key={i} type="button" className="hv-chip" aria-pressed={form.interests.includes(i)} onClick={() => toggleInterest(i)}>
                    {i}
                  </button>
                ))}
              </div>
            </div>
            <div className="hv-form-grid">
              <Field label="Daily focus target (minutes)" type="number" min="5" max="1440" value={form.daily_focus_target_min} onChange={(e) => set({ daily_focus_target_min: e.target.value })} error={errors.daily_focus_target_min} />
              <Field label="Week starts on" as="select" value={form.week_starts_on} onChange={(e) => set({ week_starts_on: Number(e.target.value) })}>
                <option value={6}>Saturday</option>
                <option value={0}>Sunday</option>
                <option value={1}>Monday</option>
              </Field>
            </div>
          </>
        )}

        <div className="hv-actions">
          <Button onClick={() => setStep((s) => s - 1)} disabled={step === 0 || saving}>Back</Button>
          {step === 1 && <Button variant="ghost" disabled={saving} onClick={() => { set({ primary_category: 'personal' }); setStep(2); }}>Skip category</Button>}
          {step === 2 && <Button variant="ghost" loading={saving} onClick={() => finish(true)}>Skip optional questions</Button>}
          {step < 2 ? (
            <Button variant="primary" onClick={next}>Continue</Button>
          ) : (
            <Button variant="primary" loading={saving} onClick={finish}>Finish setup</Button>
          )}
        </div>
      </Card>
    </div>
  );
}
