import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { OTPInput } from 'input-otp';
import { Button } from '@/components/ui/button';

const domains = ['keystonecommerce.in', 'liwip.com'];

export function Login({ onLogin, error: initialError, request }) {
  const [username, setUsername] = useState('');
  const [domain, setDomain] = useState(domains[0]);
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState('email');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const email = `${username.trim().toLowerCase()}@${domain}`;
  useEffect(() => { if (!cooldown) return; const timer = setTimeout(() => setCooldown(c => c - 1), 1000); return () => clearTimeout(timer); }, [cooldown]);
  function changeEmail(event) {
    const raw = event.target.value;
    if (!raw.includes('@')) return setUsername(raw);
    const [local, suffix] = raw.trim().split('@');
    setUsername(local);
    if (suffix) setDomain(suffix.toLowerCase());
  }
  async function send() {
    setBusy(true); setError('');
    try { await request('/api/auth/send-otp', 'POST', { email }); setStep('otp'); setCooldown(30); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function submit(event) {
    event.preventDefault();
    if (step === 'email') return send();
    setBusy(true); setError('');
    try { await request('/api/auth/verify-otp', 'POST', { email, otp }); await onLogin(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <main className="team-login-page"><div className="team-login-wrap">
    <h1 className="team-login-logo"><img src="/logo.svg" alt="Keystone" width="42" height="42" draggable="false" /></h1>
    <section className="team-login-card" aria-labelledby="sign-in-heading">
      <h2 id="sign-in-heading">{step === 'email' && username.trim() ? 'Sign in as' : 'Sign in'}</h2>
      {step === 'email' && username.trim() && <p className="team-login-address" aria-live="polite">{email}</p>}
      <form onSubmit={submit}>
        {step === 'email' ? <><label className="sr-only" htmlFor="login-email">Work email</label><div className="team-login-email">
          <input id="login-email" name="email" type="text" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck="false" required disabled={busy} value={username} onChange={changeEmail} placeholder="name" />
          <div className="team-login-domain"><span aria-hidden="true">@{domain}</span><select aria-label="Email domain" value={domain} disabled={busy} onChange={event=>setDomain(event.target.value)}>{[...new Set([...domains, domain])].map(value=><option key={value} value={value}>@{value}</option>)}</select><ChevronDown size={15} aria-hidden="true" /></div>
        </div></> : <div><label className="team-login-code-label" htmlFor="login-otp">Code sent to <strong>{email}</strong></label>
          <OTPInput id="login-otp" name="otp" aria-label="Login code" value={otp} onChange={setOtp} maxLength={6} pattern="[0-9]*" inputMode="numeric" autoComplete="one-time-code" autoFocus disabled={busy} required containerClassName="team-login-otp" render={({ slots })=><>{slots.map((slot,index)=><div key={index} className={`team-login-slot ${slot.isActive ? 'active' : ''}`}>{slot.char}{slot.hasFakeCaret && <span className="team-login-caret" />}</div>)}</>} />
        </div>}
        {error && <p className="team-login-error" role="alert">{error}</p>}
        <Button type="submit" className="team-login-submit" disabled={busy || (step === 'otp' && otp.length !== 6)}>{busy ? 'Please wait…' : step === 'email' ? 'Send login code' : 'Verify & sign in'}</Button>
      </form>
      {step === 'otp' && <div className="team-login-links"><Button variant="ghost" disabled={busy} onClick={()=>{setStep('email');setOtp('');setError('');}}>Use a different email</Button><Button variant="ghost" disabled={busy || cooldown > 0} onClick={send}>{cooldown ? `Resend in ${cooldown}s` : 'Resend code'}</Button></div>}
    </section>
  </div></main>;
}
