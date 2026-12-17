import type { AuthError } from '@supabase/supabase-js';
import { Box, Eye, EyeOff, LoaderCircle, MailCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { DEFAULT_CALIBRATION, DEFAULT_FACES } from '../../shared/defaults.ts';
import { angles, idealVector, screenRotation } from '../../shared/orientation.ts';
import { TASK_FACES } from '../../shared/types.ts';
import type { CubeState } from '../../shared/types.ts';
import { arrival, cloud, cloudKey, cloudUrl, homeUrl } from '../lib/cloud.ts';
import { useNow } from '../lib/hooks.ts';
import { GitHubMark, GoogleMark } from './Brand.tsx';
import { CubeView } from './CubeView.tsx';
import { OledScreen } from './OledScreen.tsx';

type Mode = 'signin' | 'signup' | 'forgot';
type Provider = 'google' | 'github';
const PROVIDERS: { id: Provider; name: string; mark: ReactNode }[] = [
  { id: 'google', name: 'Google', mark: <GoogleMark /> },
  { id: 'github', name: 'GitHub', mark: <GitHubMark /> },
];
const MIN_PASSWORD = 8;

const MESSAGES: Record<string, string> = {
  invalid_credentials: "That email and password don't match. Try again, or reset your password.",
  email_not_confirmed: 'Confirm your email first. Open the link we sent you, then sign in.',
  user_already_exists: 'There is already an account for this email. Sign in instead.',
  email_exists: 'There is already an account for this email. Sign in instead.',
  email_address_invalid: "That email address doesn't look right. Check it for typos.",
  email_address_not_authorized: "We can't send email to that address yet. Use Google or GitHub instead.",
  over_email_send_rate_limit: 'Too many emails were sent just now. Wait a while and try again, or use Google or GitHub.',
  over_request_rate_limit: 'Too many attempts. Wait a minute and try again.',
  same_password: 'That is already your password. Choose a different one.',
  signup_disabled: 'New accounts are turned off at the moment.',
};
const explain = (error: AuthError) =>
  MESSAGES[error.code ?? ''] ?? (/fetch|network|load failed/i.test(error.message) ? "Can't reach the cloud. Check your internet connection." : error.message);

/** The wall in front of the dashboard: sign in, create an account or ask for a new password. */
export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'form' | Provider | null>(null);
  const [error, setError] = useState(arrival.problem);
  const [sentTo, setSentTo] = useState('');
  const enabled = useProviders();

  const show = (next: Mode) => {
    setMode(next);
    setError('');
    setPassword('');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!cloud) return;
    setBusy('form');
    setError('');
    const { auth } = cloud;
    const address = email.trim();
    if (mode === 'signin') {
      const { error } = await auth.signInWithPassword({ email: address, password });
      if (error) setError(explain(error));
    } else if (mode === 'signup') {
      const { data, error } = await auth.signUp({ email: address, password, options: { emailRedirectTo: homeUrl() } });
      if (error) setError(explain(error));
      else if (!data.session) setSentTo(address);
    } else {
      const { error } = await auth.resetPasswordForEmail(address, { redirectTo: homeUrl() });
      if (error) setError(explain(error));
      else setSentTo(address);
    }
    setBusy(null);
  };

  const continueWith = async ({ id, name }: (typeof PROVIDERS)[number]) => {
    if (!cloud) return;
    setError('');
    if (enabled && !enabled[id]) return setError(`${name} sign-in hasn't been turned on for this app yet.`);
    setBusy(id);
    const { error } = await cloud.auth.signInWithOAuth({ provider: id, options: { redirectTo: homeUrl() } });
    if (!error) return;   // the browser is on its way to the provider
    setError(explain(error));
    setBusy(null);
  };

  if (sentTo) {
    return (
      <AuthLayout>
        <MailCheck size={32} className="text-accent" />
        <h1 className="mt-5 text-2xl font-semibold">Check your email</h1>
        <p className="mt-2 text-dim">
          {mode === 'forgot' ? 'If there is an account for ' : 'We sent a link to '}
          <span className="break-words text-ink">{sentTo}</span>
          {mode === 'forgot' ? ', a link to choose a new password is on its way.' : '. Open it to finish creating your account.'}
        </p>
        <p className="mt-4 text-sm text-dim">It can take a minute. If it doesn't arrive, look in your spam folder{mode === 'signup' && ', or sign in if you already have an account'}.</p>
        <TextButton className="mt-6 text-sm" onClick={() => { setSentTo(''); show('signin'); }}>Back to sign in</TextButton>
      </AuthLayout>
    );
  }

  const title = { signin: 'Sign in', signup: 'Create your account', forgot: 'Reset your password' }[mode];
  return (
    <AuthLayout>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-dim">
        {mode === 'signin' && 'Pick up where your cube left off.'}
        {mode === 'signup' && 'Your tasks and history are saved to your account.'}
        {mode === 'forgot' && "Enter your email and we'll send you a link to choose a new one."}
      </p>

      {arrival.notice && mode === 'signin' && <p role="status" className="mt-6 rounded-lg border border-good/40 bg-good/10 p-3 text-sm text-good">{arrival.notice}</p>}
      {!cloud && (
        <p className="mt-6 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm text-warn">This copy isn't connected to its cloud database yet. Follow "Cloud setup" in the README.</p>
      )}

      {mode !== 'forgot' && (
        <>
          <div className="mt-7 grid gap-3">
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy !== null || !cloud}
                onClick={() => continueWith(p)}
                className="flex h-11 items-center justify-center gap-3 rounded-lg border border-line bg-raised text-sm font-medium transition-colors enabled:hover:border-faint disabled:opacity-50"
              >
                {busy === p.id ? <Spinner /> : p.mark}Continue with {p.name}
              </button>
            ))}
          </div>
          <p className="my-6 flex items-center gap-3 text-sm text-faint before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or use your email</p>
        </>
      )}

      <form onSubmit={submit} className={`space-y-4 ${mode === 'forgot' ? 'mt-7' : ''}`}>
        <Field label="Email" type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        {mode !== 'forgot' && (
          <PasswordField
            key={mode}
            isNew={mode === 'signup'}
            value={password}
            onChange={setPassword}
            aside={mode === 'signin' && <TextButton onClick={() => show('forgot')}>Forgot password?</TextButton>}
          />
        )}
        <Problem text={error} />
        <Submit busy={busy === 'form'} disabled={busy !== null || !cloud}>{{ signin: 'Sign in', signup: 'Create account', forgot: 'Send reset link' }[mode]}</Submit>
      </form>

      <p className="mt-6 text-center text-sm text-dim">
        {mode === 'signin' && <>New here? <TextButton onClick={() => show('signup')}>Create an account</TextButton></>}
        {mode === 'signup' && <>Already have an account? <TextButton onClick={() => show('signin')}>Sign in</TextButton></>}
        {mode === 'forgot' && <TextButton onClick={() => show('signin')}>Back to sign in</TextButton>}
      </p>
    </AuthLayout>
  );
}

/** Shown after opening a reset link. */
export function NewPasswordScreen({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await cloud!.auth.updateUser({ password });
    setBusy(false);
    if (error) setError(explain(error));
    else onDone();
  };
  return (
    <AuthLayout>
      <h1 className="text-2xl font-semibold">Choose a new password</h1>
      <form onSubmit={submit} className="mt-7 space-y-4">
        <PasswordField isNew value={password} onChange={setPassword} />
        <Problem text={error} />
        <Submit busy={busy} disabled={busy}>Save and continue</Submit>
      </form>
    </AuthLayout>
  );
}

// ---------- Pieces ----------

function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <main className="flex flex-col px-6 py-8 sm:px-10">
        <p className="flex items-center gap-2.5 font-semibold"><Box size={22} className="text-accent" />Smart Routine Cube</p>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">{children}</div>
        <a href="privacy.html" target="_blank" className="self-center text-sm text-faint hover:text-ink hover:underline">Privacy policy</a>
      </main>
      <Showcase />
    </div>
  );
}

const TURN_MS = 4500;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The real 3D cube, turning from task to task, beside the form on wide screens. */
function Showcase() {
  const now = useNow(1000);
  const [opened] = useState(Date.now);
  const turns = reducedMotion ? 0 : Math.floor((now - opened) / TURN_MS);
  const face = TASK_FACES[turns % TASK_FACES.length];
  const rest = idealVector(face, DEFAULT_CALIBRATION.map);
  const cube: CubeState = {
    faces: DEFAULT_FACES,
    calibration: DEFAULT_CALIBRATION,
    sessions: [],
    openSince: opened - (1500 + (turns % TASK_FACES.length) * 740) * 1000,
    live: {
      mode: 'simulator', online: true, face, faceSince: now, settling: null, raw: rest, filtered: rest, ...angles(rest, DEFAULT_CALIBRATION.map),
      lux: 400, brightness: 100, screenRotation: screenRotation(face, 'auto'), rssi: null, battery: null, buzzedAt: 0, lastSeen: now,
    },
  };
  return (
    <aside aria-hidden className="hidden flex-col items-center justify-center border-l border-line bg-panel p-10 lg:flex">
      <div className="w-full max-w-lg">
        <CubeView cube={cube} screen={<OledScreen cube={cube} todayMinutes={{ TOP: 128, RIGHT: 74, BOTTOM: 41, LEFT: 18 }} now={now} />} />
      </div>
      <p className="mt-6 max-w-sm text-center text-xl font-medium text-balance">Turn the cube to switch tasks. It keeps track of your time.</p>
    </aside>
  );
}

function Field({ label, aside, children, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className="text-sm">
      <div className="flex justify-between"><label htmlFor={props.name}>{label}</label>{aside}</div>
      <div className="relative mt-1.5">
        <input id={props.name} className="h-11 w-full rounded-lg border border-line bg-well px-3 text-base text-ink placeholder:text-faint sm:text-sm" {...props} />
        {children}
      </div>
    </div>
  );
}

function PasswordField({ value, onChange, isNew, aside }: { value: string; onChange: (value: string) => void; isNew: boolean; aside?: ReactNode }) {
  const [visible, setVisible] = useState(false);
  return (
    <Field
      label={isNew ? `Password (at least ${MIN_PASSWORD} characters)` : 'Password'}
      aside={aside}
      type={visible ? 'text' : 'password'}
      name="password"
      autoComplete={isNew ? 'new-password' : 'current-password'}
      required
      minLength={isNew ? MIN_PASSWORD : undefined}
      style={{ paddingRight: '2.75rem' }}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <button
        type="button"
        aria-label={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible(!visible)}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-faint hover:text-ink"
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </Field>
  );
}

const Problem = ({ text }: { text: string }) => <p role="alert" className="text-sm text-bad empty:hidden">{text}</p>;

const Spinner = () => <LoaderCircle size={18} className="animate-spin" aria-hidden />;

const Submit = ({ busy, disabled, children }: { busy: boolean; disabled: boolean; children: ReactNode }) => (
  <button type="submit" disabled={disabled} className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent text-sm font-semibold text-page transition-colors enabled:hover:bg-sky-300 disabled:opacity-50">
    {busy && <Spinner />}{children}
  </button>
);

const TextButton = ({ onClick, children, className = '' }: { onClick: () => void; children: ReactNode; className?: string }) => (
  <button type="button" onClick={onClick} className={`self-start font-medium text-accent hover:underline ${className}`}>{children}</button>
);

/** Which providers the project has switched on, so a button can explain itself instead of leading to an error page. */
function useProviders(): Record<Provider, boolean> | null {
  const [enabled, setEnabled] = useState<Record<Provider, boolean> | null>(null);
  useEffect(() => {
    if (!cloud) return;
    fetch(`${cloudUrl}/auth/v1/settings`, { headers: { apikey: cloudKey } })
      .then((r) => r.json())
      .then((s) => s.external && setEnabled({ google: Boolean(s.external.google), github: Boolean(s.external.github) }))
      .catch(() => {});
  }, []);
  return enabled;
}
