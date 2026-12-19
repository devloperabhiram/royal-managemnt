import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Crown, Lock, Mail, ArrowRight, KeyRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';

export function LoginScreen() {
  const { login, requestPasswordReset } = useAuth();
  const { showToast } = useToast();

  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      await login(email, password);
      showToast('Signed in successfully', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An internal error occurred.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      await requestPasswordReset(email);
      setInfoMsg('If an account exists for this email, password reset instructions have been sent.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An internal error occurred.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-backdrop" aria-label="Royal Management Portal Sign-In">
      <motion.div
        className="login-shell"
        style={{ maxWidth: 460, gridTemplateColumns: '1fr' }}
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35 }}
      >
        <section className="login-form-panel" style={{ padding: '36px 32px' }}>
          <header style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 4 }}>
            <div className="brand-logo" style={{ width: 42, height: 42 }}>
              <Crown size={22} />
            </div>
            <div>
              <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.35rem', fontWeight: 700, margin: 0 }}>
                Royal Management — Cloud Hotel PMS
              </h1>
              <span className="brand-badge">Enterprise Hospitality SaaS</span>
            </div>
          </header>

          {mode === 'login' ? (
            <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 16 }}>
              <div>
                <h2 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: 4 }}>Sign In to Your Account</h2>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                  Verified property owners, managers, and staff may sign in with their assigned credentials.
                </p>
              </div>

              {error && (
                <div className="login-error-box" role="alert">
                  {error}
                </div>
              )}

              <div className="form-group">
                <label htmlFor="login-email" className="form-label">Email Address</label>
                <div className="input-with-icon">
                  <Mail size={16} />
                  <input
                    id="login-email"
                    type="email"
                    className="form-input"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    placeholder="name@company.com"
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="login-password" className="form-label">Password</label>
                <div className="input-with-icon">
                  <Lock size={16} />
                  <input
                    id="login-password"
                    type="password"
                    className="form-input"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    placeholder="Enter password"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="text-link-btn"
                  onClick={() => { setMode('forgot'); setError(''); setInfoMsg(''); }}
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="submit"
                className="btn btn-gold"
                style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
                disabled={submitting}
              >
                <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
                <ArrowRight size={16} />
              </button>
            </form>
          ) : (
            <form onSubmit={handleForgot} style={{ display: 'grid', gap: 16 }}>
              <div>
                <h2 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: 4 }}>Reset Account Password</h2>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                  Enter your registered email address to receive a password reset link.
                </p>
              </div>

              {error && <div className="login-error-box" role="alert">{error}</div>}
              {infoMsg && (
                <div style={{ background: 'var(--color-success-bg)', color: 'var(--color-success)', padding: '10px 12px', borderRadius: 8, fontSize: '0.82rem' }}>
                  {infoMsg}
                </div>
              )}

              <div className="form-group">
                <label htmlFor="reset-email" className="form-label">Registered Email Address</label>
                <div className="input-with-icon">
                  <KeyRound size={16} />
                  <input
                    id="reset-email"
                    type="email"
                    className="form-input"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    placeholder="name@company.com"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-gold"
                style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
                disabled={submitting}
              >
                <span>{submitting ? 'Sending...' : 'Send Reset Instructions'}</span>
              </button>

              <button
                type="button"
                className="text-link-btn"
                onClick={() => { setMode('login'); setError(''); setInfoMsg(''); }}
              >
                ← Back to Sign In
              </button>
            </form>
          )}

          <footer style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textAlign: 'center', borderTop: '1px solid var(--border-subtle)', paddingTop: 12, marginTop: 4 }}>
            Developed with ❤️ by{' '}
            <a href="https://abhirambehera.netlify.app" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold-primary)', fontWeight: 700, textDecoration: 'underline' }}>
              Abhiram
            </a>
          </footer>
        </section>
      </motion.div>
    </main>
  );
}
