import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  updateProfile,
} from 'firebase/auth';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { auth, googleProvider } from '../services/firebase';
import { CATEGORIES } from '../config/navigation';
import { formatDateTime } from '../utils/dateTime';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Field from '../components/ui/Field';
import { Avatar } from '../layouts/AppLayout';

const INTERESTS = ['Fitness', 'Reading', 'Coding', 'Learning', 'Writing', 'Design', 'Music', 'Business', 'Travel', 'Gaming', 'Health', 'Finance'];

export default function Profile() {
  const { profile, applyProfile, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { user } = profile;

  const [form, setForm] = useState({
    full_name: user.full_name || '',
    photo_url: user.photo_url || '',
    primary_category: user.primary_category,
    interests: user.interests || [],
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState('');
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const save = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.full_name.trim()) errs.full_name = 'Enter your name';
    if (form.photo_url.trim() && !/^https?:\/\/\S+$/i.test(form.photo_url.trim())) errs.photo_url = 'Enter a full http(s) image URL, or leave blank';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    try {
      if (auth?.currentUser) {
        await updateProfile(auth.currentUser, {
          displayName: form.full_name.trim(),
          photoURL: form.photo_url.trim() || null,
        });
      }
      applyProfile(
        await api.patch('/users/me', {
          full_name: form.full_name.trim(),
          photo_url: form.photo_url.trim() || null,
          primary_category: form.primary_category,
          interests: form.interests,
        })
      );
      toast.success('Profile saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleInterest = (i) =>
    set({ interests: form.interests.includes(i) ? form.interests.filter((x) => x !== i) : [...form.interests, i] });

  const downloadExport = async (format) => {
    setExporting(format);
    try {
      const { blob, filename } = await api.download(`/users/me/export?format=${format}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`${format.toUpperCase()} export downloaded`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setExporting('');
    }
  };

  const deleteAccount = async () => {
    if (deleteConfirmation !== 'DELETE MY ACCOUNT') return;
    const currentUser = auth?.currentUser;
    if (!currentUser) {
      toast.error('Your authentication session is unavailable. Sign in again and retry.');
      return;
    }
    setDeleting(true);
    try {
      const providers = currentUser.providerData.map(({ providerId }) => providerId);
      if (providers.includes('password')) {
        if (!deletePassword) {
          toast.error('Enter your password to reauthenticate.');
          return;
        }
        await reauthenticateWithCredential(
          currentUser,
          EmailAuthProvider.credential(currentUser.email, deletePassword)
        );
      } else if (providers.includes('google.com')) {
        await reauthenticateWithPopup(currentUser, googleProvider);
      } else {
        toast.error('Reauthenticate with your account provider before deletion.');
        return;
      }
      await currentUser.getIdToken(true);
      await api.delete('/users/me', { confirmation: 'DELETE MY ACCOUNT' });
      await logout();
      navigate('/login', { replace: true });
    } catch (err) {
      toast.error(err.message || 'Account deletion failed. Your account was not deleted.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1>Profile</h1>
          <p>How you appear in Havico and how it's tailored to you.</p>
        </div>
      </div>
      <form className="hv-settings" onSubmit={save} noValidate>
        <Card>
          <CardHeader>
            <h2>About you</h2>
          </CardHeader>
          <CardBody>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
              <Avatar user={{ ...user, photo_url: form.photo_url.trim() || null }} />
              <div>
                <div>{user.email || 'No email address'}</div>
                <div className="hv-muted">Account created {user.created_at ? formatDateTime(user.created_at, { timeZone: user.timezone }) : '—'}</div>
              </div>
            </div>
            <div className="hv-form-grid">
              <Field className="full" label="Full name" value={form.full_name} onChange={(e) => set({ full_name: e.target.value })} error={errors.full_name} />
              <Field className="full" label="Profile image URL" placeholder="https://…" value={form.photo_url} onChange={(e) => set({ photo_url: e.target.value })} error={errors.photo_url} />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h2>Personalisation</h2>
          </CardHeader>
          <CardBody>
            <p className="hv-muted" style={{ marginBottom: 12 }}>
              Your main purpose only affects suggestions. It never limits which features you can use.
            </p>
            <Field label="Primary purpose" as="select" value={form.primary_category} onChange={(e) => set({ primary_category: e.target.value })}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </Field>
            <div className="hv-field__label" style={{ margin: '16px 0 8px' }}>Interests</div>
            <div className="hv-chips" role="group" aria-label="Interests">
              {INTERESTS.map((i) => (
                <button key={i} type="button" className="hv-chip" aria-pressed={form.interests.includes(i)} onClick={() => toggleInterest(i)}>
                  {i}
                </button>
              ))}
            </div>
          </CardBody>
        </Card>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <Button
            icon={LogOut}
            onClick={async () => {
              await logout();
              navigate('/login', { replace: true });
            }}
          >
            Sign out
          </Button>
          <Button type="submit" variant="primary" loading={saving}>Save changes</Button>
        </div>
      </form>
      <div className="hv-settings" style={{ marginTop: 20 }}>
        <Card>
          <CardHeader><h2>Personal data export</h2></CardHeader>
          <CardBody>
            <p className="hv-muted">Download a copy of your profile, preferences and personal records.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <Button variant="secondary" loading={exporting === 'json'} disabled={!!exporting} onClick={() => downloadExport('json')}>Download JSON</Button>
              <Button variant="secondary" loading={exporting === 'csv'} disabled={!!exporting} onClick={() => downloadExport('csv')}>Download CSV</Button>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader><h2>Delete account</h2></CardHeader>
          <CardBody>
            <p className="hv-muted">This permanently deletes your Havico profile and associated personal data. You must reauthenticate to continue.</p>
            {auth?.currentUser?.providerData.some(({ providerId }) => providerId === 'password') && (
              <Field
                label="Account password"
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
              />
            )}
            <Field
              label={'Type "DELETE MY ACCOUNT" to confirm'}
              value={deleteConfirmation}
              onChange={(event) => setDeleteConfirmation(event.target.value)}
              autoComplete="off"
            />
            <Button
              variant="danger"
              loading={deleting}
              disabled={deleteConfirmation !== 'DELETE MY ACCOUNT'}
              onClick={deleteAccount}
            >
              Permanently delete account
            </Button>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
