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

const schema = z.object({
  email: z.string().trim().min(1, 'Enter your email').email('Enter a valid email'),
  password: z.string().min(1, 'Enter your password'),
});

export default function Login() {
  const { login } = useAuth();
  const [formError, setFormError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async ({ email, password }) => {
    setFormError('');
    try {
      await login(email, password); // GuestRoute redirects once auth state updates
    } catch (err) {
      setFormError(authErrorMessage(err) || '');
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to continue to Havico."
      footer={
        <>
          New to Havico? <Link to="/register">Create an account</Link>
        </>
      }
    >
      {formError && <div className="hv-alert" role="alert">{formError}</div>}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Field label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
        <Field label="Password" type="password" autoComplete="current-password" error={errors.password?.message} {...register('password')} />
        <div style={{ textAlign: 'right', marginTop: -8 }}>
          <Link to="/forgot-password">Forgot password?</Link>
        </div>
        <Button type="submit" variant="primary" size="lg" block loading={isSubmitting}>
          Sign in
        </Button>
      </form>
      <div className="hv-divider">or</div>
      <GoogleButton onError={setFormError} />
    </AuthLayout>
  );
}
