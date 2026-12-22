import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { MailCheck } from 'lucide-react';
import AuthLayout from '../../layouts/AuthLayout';
import Button from '../../components/ui/Button';
import Field from '../../components/ui/Field';
import EmptyState from '../../components/ui/EmptyState';
import { useAuth } from '../../context/AuthContext';
import { authErrorMessage } from '../../utils/authErrors';

const schema = z.object({ email: z.string().trim().min(1, 'Enter your email').email('Enter a valid email') });

export default function ForgotPassword() {
  const { resetPassword } = useAuth();
  const [sentTo, setSentTo] = useState('');
  const [formError, setFormError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async ({ email }) => {
    setFormError('');
    try {
      await resetPassword(email);
      setSentTo(email);
    } catch (err) {
      // Don't reveal whether an account exists: treat "user not found" like success.
      if (err?.code === 'auth/user-not-found') return setSentTo(email);
      setFormError(authErrorMessage(err) || '');
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your email and we'll send you a reset link."
      footer={<Link to="/login">Back to sign in</Link>}
    >
      {sentTo ? (
        <EmptyState
          icon={MailCheck}
          title="Check your inbox"
          text={`If an account exists for ${sentTo}, a password reset link is on its way. It may take a minute to arrive.`}
        />
      ) : (
        <>
          {formError && <div className="hv-alert" role="alert">{formError}</div>}
          <form onSubmit={handleSubmit(onSubmit)} noValidate>
            <Field label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
            <Button type="submit" variant="primary" size="lg" block loading={isSubmitting}>
              Send reset link
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
