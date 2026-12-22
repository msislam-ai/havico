import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import AuthLayout from '../../layouts/AuthLayout';
import Button from '../../components/ui/Button';
import Field from '../../components/ui/Field';
import { useAuth } from '../../context/AuthContext';
import { authErrorMessage } from '../../utils/authErrors';
import GoogleButton from './GoogleButton';

const schema = z
  .object({
    name: z.string().trim().min(1, 'Enter your name').max(120),
    email: z.string().trim().min(1, 'Enter your email').email('Enter a valid email'),
    password: z.string().min(8, 'Use at least 8 characters'),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { path: ['confirm'], message: 'Passwords do not match' });

export default function Register() {
  const { register: signUp, reloadProfile } = useAuth();
  const [formError, setFormError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async ({ name, email, password }) => {
    setFormError('');
    try {
      await signUp({ name, email, password });
      // The profile may have been created before the display name was saved; refresh so onboarding is prefilled.
      reloadProfile().catch(() => {});
    } catch (err) {
      setFormError(authErrorMessage(err) || '');
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="It takes a minute. You'll personalise Havico next."
      footer={
        <>
          Already have an account? <Link to="/login">Sign in</Link>
        </>
      }
    >
      {formError && <div className="hv-alert" role="alert">{formError}</div>}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Field label="Full name" autoComplete="name" error={errors.name?.message} {...register('name')} />
        <Field label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
        <Field label="Password" type="password" autoComplete="new-password" hint="At least 8 characters." error={errors.password?.message} {...register('password')} />
        <Field label="Confirm password" type="password" autoComplete="new-password" error={errors.confirm?.message} {...register('confirm')} />
        <Button type="submit" variant="primary" size="lg" block loading={isSubmitting}>
          Create account
        </Button>
      </form>
      <div className="hv-divider">or</div>
      <GoogleButton onError={setFormError} />
    </AuthLayout>
  );
}
