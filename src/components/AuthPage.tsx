import { useEffect, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { AlertCircle, Eye, EyeOff, MailCheck } from 'lucide-react';
import { auth } from '../firebase';
import { googleSignIn } from '../services/googleWorkspaceAuth';
import {
  savePendingProfileDraft,
  syncVerifiedUserProfile,
} from '../services/userProfileService';
import type { AuthUser } from '../types/navigation';
import GoogleSignInButton from './GoogleSignInButton';

interface AuthPageProps {
  initialNotice?: string | null;
  initialError?: string | null;
  onSignInSuccess: (user: AuthUser) => void;
  onSuppressAuthListener: (suppress: boolean) => void;
  onCancel: () => void;
}

type AuthMode = 'signin' | 'signup';

function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in must be enabled in Firebase Console -> Authentication -> Sign-in method.';
    case 'auth/unauthorized-continue-uri':
      return 'This app domain is not authorized yet in Firebase Console -> Authentication -> Settings -> Authorized domains.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign In to log in.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. If you are new, sign up and activate your email first.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters (we recommend 8+).';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a minute before trying again.';
    case 'auth/invalid-action-code':
    case 'auth/expired-action-code':
      return 'This activation link has expired or was already used. Sign in or request a new activation email.';
    default:
      return error instanceof Error ? error.message : 'Authentication request failed.';
  }
}

export default function AuthPage({
  initialNotice,
  initialError,
  onSignInSuccess,
  onSuppressAuthListener,
  onCancel,
}: AuthPageProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [awaitingActivation, setAwaitingActivation] = useState(false);
  const [pendingEmail, setPendingEmail] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [homeAirport, setHomeAirport] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [needsActivationResend, setNeedsActivationResend] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [statusNotice, setStatusNotice] = useState<string | null>(
    initialNotice ?? null
  );

  useEffect(() => {
    if (initialNotice) {
      setMode('signin');
      setAwaitingActivation(false);
      setStatusNotice(initialNotice);
    }
  }, [initialNotice]);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setAwaitingActivation(false);
    setNeedsActivationResend(false);
    setError(null);
    setStatusNotice(null);
  };

  const sendActivationForCredentials = async (
    targetEmail: string,
    targetPassword: string
  ) => {
    onSuppressAuthListener(true);
    try {
      const cred = await signInWithEmailAndPassword(
        auth,
        targetEmail,
        targetPassword
      );
      await sendEmailVerification(cred.user, {
        url: `${window.location.origin}/?verified=1`,
        handleCodeInApp: false,
      });
    } finally {
      await signOut(auth).catch(() => undefined);
      onSuppressAuthListener(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setStatusNotice(null);
    setNeedsActivationResend(false);

    const trimmedEmail = email.trim().toLowerCase();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (mode === 'signup' && name.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }

    if (!emailPattern.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    if (mode === 'signup' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);

    if (mode === 'signup') {
      onSuppressAuthListener(true);
      try {
        const cred = await createUserWithEmailAndPassword(
          auth,
          trimmedEmail,
          password
        );
        await updateProfile(cred.user, { displayName: name.trim() });
        savePendingProfileDraft(trimmedEmail, {
          name: name.trim(),
          homeAirport: homeAirport.trim().toUpperCase() || undefined,
        });
        await sendEmailVerification(cred.user, {
          url: `${window.location.origin}/?verified=1`,
          handleCodeInApp: false,
        });
        // Keep the user logged out until they click the activation link in their email.
        await signOut(auth);
        setPendingEmail(trimmedEmail);
        setAwaitingActivation(true);
      } catch (err) {
        await signOut(auth).catch(() => undefined);
        setError(formatFirebaseAuthError(err));
      } finally {
        onSuppressAuthListener(false);
        setSubmitting(false);
      }
      return;
    }

    // Sign In with email and password, strictly blocking unactivated accounts.
    onSuppressAuthListener(true);
    try {
      const cred = await signInWithEmailAndPassword(
        auth,
        trimmedEmail,
        password
      );
      await cred.user.reload();

      if (!cred.user.emailVerified) {
        await signOut(auth);
        onSuppressAuthListener(false);
        setNeedsActivationResend(true);
        setError(
          'Your account is not activated yet. Click the activation link sent to your email before signing in.'
        );
        return;
      }

      const profile = await syncVerifiedUserProfile(cred.user);
      onSuppressAuthListener(false);
      onSignInSuccess(profile);
    } catch (err) {
      await signOut(auth).catch(() => undefined);
      onSuppressAuthListener(false);
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendActivation = async () => {
    const targetEmail = (pendingEmail || email).trim().toLowerCase();
    if (!targetEmail || !password) {
      setError('Enter your email and password to resend the activation email.');
      return;
    }
    setError(null);
    setStatusNotice(null);
    setSubmitting(true);
    try {
      await sendActivationForCredentials(targetEmail, password);
      setStatusNotice(`Activation email sent again to ${targetEmail}.`);
      setNeedsActivationResend(false);
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setStatusNotice(null);
    setSubmitting(true);
    onSuppressAuthListener(true);
    try {
      const result = await googleSignIn();
      const profile = await syncVerifiedUserProfile(result.user);
      onSuppressAuthListener(false);
      onSignInSuccess(profile);
    } catch (err) {
      onSuppressAuthListener(false);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request'
      ) {
        setError('Google sign-in popup was closed before finishing.');
      } else {
        setError(formatFirebaseAuthError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (awaitingActivation) {
    return (
      <section
        aria-label="Email activation required"
        className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-slate-50"
      >
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
          <div className="w-11 h-11 rounded-full bg-sky-50 flex items-center justify-center text-sky-700">
            <MailCheck className="w-6 h-6" />
          </div>

          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-950">
              Activate your account via email
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              We sent an activation link to{' '}
              <span className="font-medium text-slate-900">{pendingEmail}</span>.
              Open that email and click the activation link—you will be redirected back to Sign In where you can log in with your email and password.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
              <span>{error}</span>
            </div>
          )}

          {statusNotice && (
            <div
              role="status"
              className="px-3.5 py-2.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg"
            >
              {statusNotice}
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={handleResendActivation}
              className="w-full px-5 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors duration-150 cursor-pointer"
            >
              {submitting ? 'Sending...' : 'Resend Activation Email'}
            </button>
            <button
              type="button"
              onClick={() => {
                setAwaitingActivation(false);
                setMode('signin');
                setStatusNotice(null);
                setError(null);
              }}
              className="w-full px-5 py-2.5 text-sm font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors duration-150 cursor-pointer"
            >
              Go to Sign In
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Account authentication"
      className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-slate-50"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            {mode === 'signin' ? 'Sign in to Wayfare' : 'Create your account'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {mode === 'signin'
              ? 'Enter your activated email and password to sign in.'
              : 'After submitting, activate your account from the email link before signing in.'}
          </p>
        </div>

        {/* Mode Switcher */}
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-6"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            onClick={() => switchMode('signin')}
            className={`py-2 text-sm font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              mode === 'signin'
                ? 'bg-white text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => switchMode('signup')}
            className={`py-2 text-sm font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              mode === 'signup'
                ? 'bg-white text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {error && (
            <div
              role="alert"
              className="space-y-2 px-3.5 py-2.5 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-700 mt-0.5" />
                <span>{error}</span>
              </div>
              {needsActivationResend && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleResendActivation}
                  className="text-xs font-semibold text-rose-900 underline hover:no-underline cursor-pointer"
                >
                  Resend activation email
                </button>
              )}
            </div>
          )}

          {statusNotice && (
            <div
              role="status"
              className="px-3.5 py-2.5 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg"
            >
              {statusNotice}
            </div>
          )}

          {mode === 'signup' && (
            <div>
              <label
                htmlFor="auth-name"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Full Name
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Samira Patel"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="traveller@example.com"
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
            />
          </div>

          {mode === 'signup' && (
            <div>
              <label
                htmlFor="auth-airport"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Home Airport Code{' '}
                <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                id="auth-airport"
                type="text"
                maxLength={5}
                value={homeAirport}
                onChange={(e) => setHomeAirport(e.target.value)}
                placeholder="LON, NYC, SIN"
                className="w-full px-3.5 py-2.5 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 placeholder:normal-case placeholder:font-sans focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="auth-password"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={
                  mode === 'signin' ? 'current-password' : 'new-password'
                }
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full pl-3.5 pr-11 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-md cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {mode === 'signup' && (
            <div>
              <label
                htmlFor="auth-confirm-password"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Confirm Password
              </label>
              <input
                id="auth-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
              />
            </div>
          )}

          <div className="pt-2 flex flex-col gap-2.5">
            <button
              type="submit"
              disabled={submitting}
              className="w-full px-5 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700"
            >
              {submitting
                ? 'Please wait...'
                : mode === 'signin'
                  ? 'Sign In'
                  : 'Create Account'}
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="w-full px-5 py-2.5 text-sm font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700"
            >
              Return Home
            </button>
          </div>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200" />
          <span className="text-xs font-medium text-slate-400">or</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <div className="flex justify-center">
          <GoogleSignInButton
            onClick={() => void handleGoogleSignIn()}
            disabled={submitting}
          />
        </div>
      </div>
    </section>
  );
}
