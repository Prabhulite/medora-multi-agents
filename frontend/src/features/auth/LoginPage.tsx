import { useState, type FormEvent, useEffect } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import brandPanel from '../../assets/medora/login-brand-panel.png';
import softserveHub from '../../assets/medora/softserve-hub.png';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { LicenseBanner } from '../../components/layout/LicenseBanner';
import { useAuth } from './AuthContext';
import './LoginPage.css';

type LoginField = 'username' | 'password';

const icon = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

export function LoginPage() {
  const { user, loading, login, loginWithCode } = useAuth();
  // Two-step sign-in: after a right password, the server asks for the authenticator code.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // Remembered per computer: once ticked here, it stays ticked next time.
  const [rememberMe, setRememberMe] = useState(() => { try { return localStorage.getItem('medora.rememberMe') === '1'; } catch { return false; } });
  const { errors, setFieldErrors, clearError, clearAllErrors } = useFieldErrors<LoginField>();
  const [formError, setFormError] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { document.title = 'Sign in - Medora'; }, []);

  if (!loading && user) {
    return <Navigate to={import.meta.env.MODE === 'doctor' ? '/doctor' : '/'} replace />;
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError('');
    clearAllErrors();
    const nextErrors: Partial<Record<LoginField, string>> = {};
    if (!username.trim()) nextErrors.username = 'Username is required';
    if (!password) nextErrors.password = 'Password is required';
    if (Object.keys(nextErrors).length) { setFieldErrors(nextErrors); return; }
    setSubmitting(true);
    try {
      try { localStorage.setItem('medora.rememberMe', rememberMe ? '1' : '0'); } catch { /* private mode */ }
      const result = await login({ username: username.trim(), password, rememberMe });
      if (result.twoFactorRequired) {
        setChallenge(result.challenge);
        setCode('');
        setUseRecovery(false);
        return;
      }
      navigate('/', { replace: true });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!challenge) return;
    setFormError('');
    const entered = code.trim();
    if (!useRecovery && !/^\d{6}$/.test(entered.replace(/\s/g, ''))) { setFormError('Enter the 6-digit code from your authenticator app'); return; }
    if (useRecovery && entered.replace(/[\s-]/g, '').length < 8) { setFormError('Enter one of your recovery codes, like 7KQ4-M2XP'); return; }
    setSubmitting(true);
    try {
      const { usedRecoveryCode } = await loginWithCode(challenge, entered);
      // After a recovery code, open Account security so the user sees how many are left (and can set up a new phone).
      navigate(usedRecoveryCode ? (import.meta.env.MODE === 'doctor' ? '/doctor/security' : '/account/security') : '/', { replace: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'That code is not right';
      setFormError(message);
      setCode('');
      // The challenge expired or had too many tries: back to the password.
      if (/again|timed out|Too many/i.test(message)) { setChallenge(null); setPassword(''); }
    } finally {
      setSubmitting(false);
    }
  };

  const backToPassword = () => { setChallenge(null); setCode(''); setPassword(''); setFormError(''); };

  return (
    <div className="signin">
      <div className="signin__card">
        {/* The brand panel is one designed image; its words are repeated for screen readers. */}
        <section className="signin__brand">
          <img className="signin__brand-art" src={brandPanel} alt="" />
          <div className="signin__sr">
            <h2>Welcome Back!</h2>
            <p>Sign in to Medora HMS to manage hospital operations, patient care, and services seamlessly.</p>
            <ul><li>Manage Operations</li><li>Enhance Patient Care</li><li>Improve Efficiency</li></ul>
          </div>
        </section>

        <section className="signin__panel">
          {challenge ? (
          <form className="signin__form" onSubmit={onSubmitCode} noValidate>
            <span className="signin__accent" aria-hidden="true" />
            <h1>Two-step sign-in</h1>
            <p className="signin__subtitle">{useRecovery ? 'Enter one of your recovery codes.' : `Open your authenticator app and enter the 6-digit code for ${username.trim()}.`}</p>
            {formError ? <div className="signin__alert" role="alert">{formError}</div> : null}
            <label className="signin__field">
              <span className="signin__field-icon">{icon('M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm4 16h2M9 9l2 2 4-4')}</span>
              <input name="code" autoFocus autoComplete="one-time-code" inputMode={useRecovery ? 'text' : 'numeric'} maxLength={useRecovery ? 12 : 7}
                placeholder={useRecovery ? 'XXXX-XXXX' : '6-digit code'} aria-label={useRecovery ? 'Recovery code' : 'Authenticator code'} value={code}
                onChange={(event) => { setCode(useRecovery ? event.target.value.toUpperCase() : event.target.value.replace(/[^\d\s]/g, '')); setFormError(''); }} />
            </label>
            <div className="signin__row">
              <button type="button" className="signin__forgot" onClick={() => { setUseRecovery((v) => !v); setCode(''); setFormError(''); }}>
                {useRecovery ? 'Use the authenticator app instead' : 'Lost your phone? Use a recovery code'}
              </button>
              <button type="button" className="signin__forgot" onClick={backToPassword}>Back</button>
            </div>
            {useRecovery ? <p className="signin__note">Each recovery code works once. No codes left? Ask your administrator to reset two-step sign-in (Users → your account).</p> : null}
            <button type="submit" className="signin__submit" disabled={submitting}>
              {submitting ? <span className="signin__spinner" aria-hidden="true" /> : null}
              <span>{submitting ? 'Checking…' : 'Verify'}</span>
            </button>
          </form>
          ) : (
          <form className="signin__form" onSubmit={onSubmit} noValidate>
            <span className="signin__accent" aria-hidden="true" />
            <h1>Sign In</h1>
            <p className="signin__subtitle">Access your Medora HMS account</p>

            <LicenseBanner compact />
            {formError ? <div className="signin__alert" role="alert">{formError}</div> : null}

            <label className={`signin__field${errors.username ? ' has-error' : ''}`}>
              <span className="signin__field-icon">{icon('M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm-8 9c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5')}</span>
              <input name="username" autoComplete="username" placeholder="Username" aria-label="Username" value={username}
                onChange={(event) => { setUsername(event.target.value); clearError('username'); }} aria-invalid={Boolean(errors.username)} />
            </label>
            {errors.username ? <small className="signin__error">{errors.username}</small> : null}

            <label className={`signin__field${errors.password ? ' has-error' : ''}`}>
              <span className="signin__field-icon">{icon('M6 11h12a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 18 21H6a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 6 11Zm2 0V8a4 4 0 0 1 8 0v3M12 14.5v3M10.5 16h3')}</span>
              <input name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Password" aria-label="Password" value={password}
                onChange={(event) => { setPassword(event.target.value); clearError('password'); }} aria-invalid={Boolean(errors.password)} />
              <button type="button" className="signin__eye" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} title={showPassword ? 'Hide password' : 'Show password'}>
                {showPassword
                  ? icon('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z')
                  : icon('M3 3l18 18M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6A17.3 17.3 0 0 0 2 12s3.6 7 10 7a9.9 9.9 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2')}
              </button>
            </label>
            {errors.password ? <small className="signin__error">{errors.password}</small> : null}

            <div className="signin__row">
              <label className="signin__remember" title="Stay signed in for 30 days. Leave unticked on shared computers.">
                <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} />
                <span>Remember me</span>
              </label>
              <button type="button" className="signin__forgot" onClick={() => setForgotOpen((v) => !v)} aria-expanded={forgotOpen}>Forgot Password?</button>
            </div>
            {forgotOpen ? <p className="signin__note">Ask your hospital administrator to reset your password (Users → Reset password). For your safety, passwords are not sent by email.</p> : null}

            <button type="submit" className="signin__submit" disabled={submitting}>
              {submitting ? <span className="signin__spinner" aria-hidden="true" /> : null}
              <span>{submitting ? 'Signing in…' : 'Sign In'}</span>
              {!submitting ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h15M14 6l6 6-6 6" /></svg> : null}
            </button>

            <div className="signin__powered">
              <span className="signin__rule" aria-hidden="true" />
              <span>Powered by</span>
              <img src={softserveHub} alt="SoftServe Hub" />
              <span className="signin__rule" aria-hidden="true" />
            </div>
          </form>
          )}
        </section>
      </div>
    </div>
  );
}
