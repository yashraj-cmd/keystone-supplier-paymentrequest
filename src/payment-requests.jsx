import { Login } from './login';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { PortalShell } from './portal-shell';
import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Bell, Check, CheckCheck, ChevronRight, CircleHelp, Clock3, CreditCard, FileCheck2, FileText, LayoutGrid, LogOut, Mail, Moon, Plus, Search, ShieldCheck, Sun, Upload, Wallet, Share2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { today, money, emptyDB, exportCSV } from '@/lib/format';
import { P, has } from '@/lib/access';
import { ProfileSection } from './profile-section';
import { PaymentProofShare } from './request-share';
import { MAX_PAYMENT_PROOF_BYTES, PAYMENT_PROOF_ACCEPT, paymentProofMime } from '@/lib/payment-proof';

async function api(path, method = 'GET', body) {
  const response = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) });
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || 'The request could not be completed.'); error.status = response.status; throw error; }
  return data;
}
const dateOf = date => date ? new Date(date.length === 10 ? date + 'T12:00:00' : date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
function Status({ value }) { const Icon = value === 'Paid' ? CheckCheck : value === 'Accepted' ? Check : value === 'Rejected' ? X : Clock3; return <span className={`status status-${value === 'Paid' ? 'fully-paid' : value === 'Accepted' ? 'pending-finance' : value === 'Rejected' ? 'rejected' : 'pending-approval'}`}><Icon size={12} />{value}</span>; }
function Field({ label, name, children, wide = false, multiline, ...props }) { return <label className={wide ? 'field wide' : 'field'}><span>{label}{props.required && <span className="text-primary"> *</span>}</span>{children ? <select name={name} {...props}>{children}</select> : multiline ? <textarea name={name} {...props} /> : <input name={name} {...props} />}</label>; }
function Modal({ title, description, children, onClose, wide = false, busy }) { return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent className={`payment-modal ${wide ? 'modal-wide' : ''}`} showCloseButton={!busy}><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>{children}</DialogContent></Dialog>; }
function Brand() { return <div className="brand"><span className="brand-symbol">li</span><span className="brand-word">liwip<span>Axis</span></span></div>; }

export function PaymentRequests() {
  const [auth, setAuth] = useState({ loading: true, user: null, error: '' });
  async function refresh() {
    try { const data = await api('/api/auth/me'); setAuth({ loading: false, user: data.user, error: '' }); }
    catch (error) { setAuth({ loading: false, user: null, error: error.status === 401 ? '' : error.message }); }
  }
  useEffect(() => { refresh(); }, []);
  if (auth.loading) return <div className="auth-page"><Brand /><p className="muted-copy" role="status">Checking your session…</p></div>;
  if (!auth.user) return <Login request={api} error={auth.error} onLogin={refresh} />;
  return <Dashboard key={auth.user.id} user={auth.user} refreshAuth={refresh} onExpired={() => setAuth({ loading: false, user: null, error: 'Your session expired. Please sign in again.' })} onLogout={async () => { await api('/api/auth/logout', 'POST', {}); setAuth({ loading: false, user: null, error: '' }); }} />;
}

function Dashboard({ user, onExpired, onLogout, refreshAuth }) {
  const location = useLocation(); const navigate = useNavigate(); const [searchParams] = useSearchParams();
  const isProfile = location.pathname.startsWith('/profile');
  const isDashboard = location.pathname === '/';
  const requestedStatus = searchParams.get('status');
  const tab = ['All requests', 'Pending', 'Accepted', 'Paid', 'Rejected'].includes(requestedStatus) ? requestedStatus : 'All requests';
  const [db, setDB] = useState(emptyDB); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [query, setQuery] = useState(''); const [sort, setSort] = useState('newest'); const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null); const [selectedId, setSelectedId] = useState(null); const [busy, setBusy] = useState(false); const [showNotifications, setShowNotifications] = useState(false);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  const active = useRef(true); const requestSequence = useRef(0); const mutating = useRef(false);
  const canCreate = has(user, P.CREATE); const canPay = has(user, P.PAY) && has(user, P.READ_ALL);
  const selected = db.requests.find(r => r.id === selectedId);
  async function handleError(e) { if (e.status === 401) { setDB(emptyDB()); onExpired(); } else { setError(e.message || 'The server could not be reached.'); if (e.status === 403) { setDB(emptyDB()); await refreshAuth(); } } }
  async function load() { const sequence = ++requestSequence.current; try { const data = await api('/api/payments'); if (active.current && sequence === requestSequence.current) { setDB(data); setError(''); } } catch (e) { if (active.current && sequence === requestSequence.current) await handleError(e); } finally { if (active.current) setLoading(false); } }
  useEffect(() => { active.current = true; load(); const refresh = () => { if (!document.hidden && !mutating.current) { load(); refreshAuth(); } }; const timer = setInterval(refresh, 15000); window.addEventListener('focus', refresh); return () => { active.current = false; clearInterval(timer); window.removeEventListener('focus', refresh); }; }, [user.id]);
  async function action(path, fields, message, nextModal = null) {
    if (mutating.current) return;
    mutating.current = true; setBusy(true); setError(''); ++requestSequence.current;
    try { const data = await api(path, 'POST', fields); if (active.current) { setDB(data); setNotice(message); setModal(nextModal); } return true; }
    catch (e) { await handleError(e); return false; }
    finally { mutating.current = false; setBusy(false); }
  }
  function open(type, id) { setError(''); setNotice(''); if (id) setSelectedId(id); setModal(type); }
  function filterBy(next) { setPage(1); navigate('/payment-requests' + (next === 'All requests' ? '' : '?status=' + encodeURIComponent(next))); }
  const filtered = db.requests.filter(r => (tab === 'All requests' || r.status === (tab === 'Pending' ? 'Pending payment' : tab)) && [r.id, r.supplier, r.invoiceRef, r.createdByName, r.payment?.utr].join(' ').toLowerCase().includes(query.toLowerCase())).sort((a, b) => sort === 'amount' ? b.amount - a.amount : sort === 'due' ? (a.dueDate || '9999').localeCompare(b.dueDate || '9999') : b.createdAt.localeCompare(a.createdAt));
  const pages = Math.max(1, Math.ceil(filtered.length / 8)); const currentPage = Math.min(page, pages); const visible = filtered.slice((currentPage - 1) * 8, currentPage * 8);
  const pending = db.requests.filter(r => r.status === 'Pending payment'); const accepted = db.requests.filter(r => r.status === 'Accepted'); const paid = db.requests.filter(r => r.status === 'Paid');
  const unread = db.notifications.filter(n => !n.read).length;
  const stats = [
    { title: 'Total requested', value: money(db.requests.filter(r => r.status !== 'Rejected').reduce((s, r) => s + r.amount, 0)), detail: `${db.requests.length} requests visible to you`, icon: FileText, target: 'All requests' },
    { title: 'Pending review', value: money(pending.reduce((s, r) => s + r.amount, 0)), detail: `${pending.length} requests to review`, icon: Clock3, target: 'Pending' },
    { title: 'Payments completed', value: money(paid.reduce((s, r) => s + r.amount, 0)), detail: `${paid.length} invoices settled`, icon: CheckCheck, target: 'Paid' },
    { title: 'Your notifications', value: String(unread).padStart(2, '0'), detail: 'Request and payment updates', icon: Bell, notifications: true },
  ];
  function toggleTheme() { const next = !dark; document.documentElement.dataset.theme = next ? 'dark' : 'light'; setDark(next); try { localStorage.setItem('supplier-payment-theme', next ? 'dark' : 'light'); } catch {} }
  async function logout() { try { await onLogout(); } catch (e) { setError(e.message); } }
  const sharedRequest = searchParams.get('request');
  const openedShare = useRef(null);
  useEffect(() => {
    if (!sharedRequest) { openedShare.current = null; return; }
    if (loading || openedShare.current === sharedRequest) return;
    openedShare.current = sharedRequest;
    if (db.requests.some(r => r.id === sharedRequest)) { setSelectedId(sharedRequest); setModal('detail'); }
    else setError('Request not found or you do not have access.');
  }, [sharedRequest, loading, db.requests]);
  const close = () => { if (!busy) { setModal(null); setError(''); if (sharedRequest) { const params = new URLSearchParams(searchParams); params.delete('request'); navigate(location.pathname + (params.size ? '?' + params : ''), { replace: true }); } } };
  async function selectNotification(n) { setSelectedId(n.requestId); setModal('detail'); setShowNotifications(false); if (!n.read) await action(`/api/notifications/${n.id}/read`, {}, '', 'detail'); }
  function submitFields(e, handler) { e.preventDefault(); handler(Object.fromEntries(new FormData(e.currentTarget))); }
  return <PortalShell user={user} requestCount={db.requests.length} unread={unread} canCreate={canCreate} busy={busy || loading} dark={dark}
    onTheme={toggleTheme}
    onNew={() => open('new')} onNotifications={() => setShowNotifications(v => !v)} notificationsOpen={showNotifications}
>
    {showNotifications && <section className="notifications-panel" aria-label="Notifications"><div className="workflow-heading"><h3>Notifications <span>{unread} unread</span></h3><Button variant="ghost" size="icon-sm" aria-label="Close notifications" onClick={() => setShowNotifications(false)}><X /></Button></div><p className="muted-copy">Updates refresh every 15 seconds.</p>{db.notifications.map(n => <button disabled={busy} className={`notification-item ${n.read ? '' : 'unread'}`} key={n.id} onClick={() => selectNotification(n)}><strong>{n.title}</strong><span>{n.text}</span><small>{new Date(n.at).toLocaleString('en-IN')}</small></button>)}{!db.notifications.length && <p className="muted-copy">You’re all caught up.</p>}</section>}
    <main className="main-content">{error && !modal && <div className="feedback error" role="alert">{error}<Button variant="ghost" size="sm" onClick={load}>Retry</Button></div>}{notice && <div className="feedback success" role="status"><Check size={16} />{notice}<button aria-label="Dismiss notification" onClick={() => setNotice('')}><X size={16} /></button></div>}
{isProfile ? <ProfileSection user={user} path={location.pathname} request={api} onSessionChanged={refreshAuth} onAuthError={handleError} dark={dark} onTheme={toggleTheme} onLogout={logout} busy={busy} /> : <><div className="page-heading"><h1>{isDashboard ? 'Dashboard' : 'Payment requests'}</h1></div>
      {isDashboard && <><section className="stats" aria-label="Payment overview">{stats.map(({ title, value, detail, icon: Icon, target, notifications }, i) => <button className={`stat ${i === 1 ? 'stat-highlight' : ''}`} key={title} onClick={() => notifications ? setShowNotifications(true) : filterBy(target)}><div className="stat-top"><span>{title}</span><span className="stat-icon"><Icon size={17} /></span></div><div className="stat-value">{value}</div><div className="stat-bottom"><span>{detail}</span><ArrowUpRight size={15} /></div></button>)}</section>
      <div className="dashboard-grid"><section className="overview-panel"><h2>Payment overview</h2>{[['Pending review', 'Pending', pending], ['Accepted', 'Accepted', accepted], ['Paid', 'Paid', paid], ['Rejected', 'Rejected', db.requests.filter(r => r.status === 'Rejected')]].map(([label, target, requests]) => <button className="overview-status-row" key={label} onClick={() => filterBy(target)}><div><strong>{label}</strong><small>{money(requests.reduce((sum, r) => sum + r.amount, 0))}</small></div><span>{requests.length}</span><ArrowRight size={16} /></button>)}</section><section className="overview-panel"><h2>Recent activity</h2>{db.audit.slice(0, 6).map(item => <button key={item.id} className="activity-item" onClick={() => open('detail', item.ref)}><Clock3 size={16} /><div><strong>{item.action} · {item.ref}</strong><small>{item.user} · {dateOf(item.at)}</small></div></button>)}{!db.audit.length && <p className="muted-copy">New requests and payments will appear here.</p>}</section></div></>}
      {!isDashboard && <section className="requests-panel"><div className="panel-heading"><div><h2>{canPay ? 'Team payment requests' : 'Your payment requests'} <span>{db.requests.length}</span></h2></div><div className="panel-actions"><Button variant="outline" size="sm" disabled={loading} onClick={() => exportCSV(filtered)}><ArrowDownToLine />Export CSV</Button></div></div><div className="tabs" role="tablist" aria-label="Request status">{['All requests', 'Pending', 'Accepted', 'Paid', 'Rejected'].map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => filterBy(t)}>{t}{t === 'Pending' && <span>{pending.length}</span>}</button>)}</div><div className="table-toolbar"><label className="search"><Search size={17} /><input aria-label="Search payment requests" placeholder="Search invoice, supplier, requester or UTR…" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} /></label><div className="table-filters"><select aria-label="Sort payment requests" value={sort} onChange={e => setSort(e.target.value)}><option value="newest">Newest first</option><option value="amount">Highest amount</option><option value="due">Required-by date</option></select></div></div>
      <div className="table-scroll"><table className="request-table"><thead><tr><th>Request / raised on</th><th>Supplier / invoice</th><th>Raised by</th><th className="numeric">Amount</th><th>Status</th><th>UTR / required by</th><th><span className="sr-only">Request actions</span></th></tr></thead><tbody>{visible.map(r => <tr key={r.id} className="clickable-request-row" tabIndex={0} aria-label={`Payment request ${r.id}`} onClick={event => { if (!event.target.closest('button,a,input,select,textarea')) open('detail', r.id); }} onKeyDown={event => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); open('detail', r.id); } }}><td><button className="request-link" onClick={() => open('detail', r.id)}>{r.id}</button><small>{dateOf(r.createdAt)}</small></td><td><div className="supplier-cell"><span className="supplier-avatar">{r.supplier[0]}</span><div><strong>{r.supplier}</strong><small>{r.invoiceRef}</small></div></div></td><td>{r.createdByName}<small>{r.paymentOption}</small></td><td className="numeric"><strong>{money(r.amount)}</strong></td><td><Status value={r.status} /></td><td>{r.payment?.utr || 'Awaiting payment'}<small>{r.payment ? `Paid ${dateOf(r.payment.date)}` : dateOf(r.dueDate)}</small></td><td><div className="request-row-actions"><PaymentProofShare compact request={r} requestId={r.id} documents={db.documents} disabled={busy} /><Button variant="ghost" size="icon-sm" aria-label={`Open ${r.id}`} onClick={() => open('detail', r.id)}><ArrowUpRight size={17} /></Button></div></td></tr>)}</tbody></table></div>
      {!visible.length && <div className="empty-state"><div className="empty-icon"><FileText size={27} /></div><h3>{loading ? 'Loading your requests…' : db.requests.length ? 'No matching requests' : 'No requests yet'}</h3>{!loading && canCreate && !db.requests.length && <Button className="primary-button" onClick={() => open('new')}><Plus />Raise your first request</Button>}</div>}
      <div className="table-footer"><span>{filtered.length ? `${(currentPage - 1) * 8 + 1}–${Math.min(currentPage * 8, filtered.length)} of ${filtered.length} requests` : '0 requests'}</span><div><Button variant="ghost" size="sm" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ArrowLeft />Previous</Button><span className="page-number">{currentPage}</span><Button variant="ghost" size="sm" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Next<ArrowRight /></Button></div></div></section>}
    </>}</main>
    {modal && <Modal title={modal === 'new' ? 'New payment request' : modal === 'detail' ? selected?.id || 'Request' : modal === 'pay' ? 'Record completed payment' : modal === 'reject' ? 'Reject payment request' : 'From invoice to payment'} description={modal === 'new' ? 'Supplier invoice and payment details' : modal === 'detail' ? `${selected?.supplier || ''} · ${selected?.invoiceRef || ''}` : modal === 'pay' ? 'Make the transfer using the supplier details, then record its UTR here.' : 'Supplier payment requests · V1'} wide={['new', 'detail'].includes(modal)} onClose={close} busy={busy}>
      {error && <div className="feedback error" role="alert">{error}</div>}
      {modal === 'new' && <RequestForm busy={busy} onClose={close} onError={setError} onSubmit={async fields => { const saved = await action('/api/payments', fields, 'Request submitted. Your admin has been notified.'); if (saved) navigate('/payment-requests'); }} />}
      {modal === 'detail' && selected && <><div className="detail-toolbar"><PaymentProofShare request={selected} requestId={selected.id} documents={db.documents} disabled={busy} /></div><div className="detail-summary"><div><Status value={selected.status} /><h2>{money(selected.amount)}</h2><p>Invoice {selected.invoiceRef}</p></div><div className="balance-box"><span>Raised by</span><strong>{selected.createdByName}</strong><small>{dateOf(selected.createdAt)}</small></div></div><div className="detail-grid">{[['Supplier', selected.supplier], ['GSTIN', selected.gstin], ['Supplier WhatsApp', selected.supplierPhone], ['Required by', dateOf(selected.dueDate)], ['Payment option', selected.paymentOption], ['Beneficiary', selected.beneficiary], ['UPI ID', selected.upiId], ['Bank account', selected.account], ['IFSC', selected.ifsc], ['Bank name', selected.bankName], ['Accepted by', selected.acceptedByName]].filter(([,v]) => v).map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>{selected.remarks && <div className="detail-notes"><h3>Request notes</h3><p>{selected.remarks}</p></div>}<div className="detail-section"><h3>Invoice & payment documents</h3>{!db.documents.some(d => d.requestId === selected.id && d.kind !== 'payment-proof') && <p className="muted-copy">No attachments provided.</p>}{db.documents.filter(d => d.requestId === selected.id && d.kind !== 'payment-proof').map(d => <div key={d.id}><a className="document-link" href={d.url} target="_blank" rel="noreferrer"><FileText size={17} /><span>{d.filename}<small>{d.kind === 'invoice' ? 'Supplier invoice' : 'Supplier payment QR'}</small></span><ArrowDownToLine size={16} /></a>{d.kind === 'qr' && d.mime.startsWith('image/') && <img className="payment-qr" src={d.url} alt={`Payment QR supplied for ${selected.supplier}`} />}</div>)}</div>{selected.payment && <div className="paid-panel"><CheckCheck size={22} /><div><h3>Payment completed</h3><strong>UTR: {selected.payment.utr}</strong><p>{money(selected.payment.amount)} · {selected.payment.method} · {dateOf(selected.payment.date)}</p><small>Recorded by {selected.payment.recordedByName}. The requester has been notified.</small>{selected.payment.supplierWhatsapp && <small>Supplier WhatsApp: {({'disabled':'Not enabled','no-number':'No number on request','not-configured':'Not configured','queued':'Queued','sending':'Sending…','retrying':'Retrying','failed':'Failed','submitted':'Submitted to AiSensy'})[selected.payment.supplierWhatsapp.status] || selected.payment.supplierWhatsapp.status}</small>}</div></div>}{selected.payment && <PaymentProofFiles documents={db.documents} requestId={selected.id} />}{selected.rejectionReason && <div className="feedback error">Reason: {selected.rejectionReason}</div>}<details className="detail-section"><summary>Request activity</summary>{db.audit.filter(a => a.ref === selected.id).map(a => <div className="trail-row" key={a.id}><Clock3 size={14} /><div><strong>{a.action} · {a.user}</strong><small>{new Date(a.at).toLocaleString('en-IN')} · {a.detail}</small></div></div>)}</details>{canPay && ['Pending payment', 'Accepted'].includes(selected.status) && <div className="detail-actions"><Button variant="outline" disabled={busy} onClick={() => open('reject')}>Reject request</Button>{selected.status === 'Pending payment' ? <Button className="primary-button" disabled={busy} onClick={() => action(`/api/payments/${selected.id}/accept`, {}, 'Request accepted.', 'detail')}><Check />Accept request</Button> : <Button className="primary-button" disabled={busy} onClick={() => open('pay')}><CreditCard />Record payment & UTR</Button>}</div>}</>}
      {modal === 'pay' && selected && <PaymentForm request={selected} busy={busy} onPreparing={setBusy} onError={setError} onBack={() => setModal('detail')} onSubmit={fields => action(`/api/payments/${selected.id}/pay`, fields, 'Payment recorded. The procurement member has been notified.', 'detail')} />}
      {modal === 'reject' && selected && <form onSubmit={e => submitFields(e, fields => action(`/api/payments/${selected.id}/reject`, fields, 'Request rejected. The requester has been notified.', 'detail'))}><Field label="Reason for rejection" name="reason" required multiline disabled={busy} /><div className="form-actions"><Button type="button" variant="ghost" disabled={busy} onClick={() => setModal('detail')}>Back</Button><Button variant="destructive" disabled={busy}>{busy ? 'Saving…' : 'Reject & notify'}</Button></div></form>}
    </Modal>}
  </PortalShell>;
}

function PaymentProofFiles({ documents, requestId }) {
  const proofs = documents.filter(d => d.requestId === requestId && d.kind === 'payment-proof');
  if (!proofs.length) return null;
  return <section className="detail-section"><h3>Payment proof</h3>{proofs.map(proof => <div key={proof.id}><a className="document-link" href={proof.url} target="_blank" rel="noreferrer"><FileText size={17} /><span>{proof.filename}<small>{proof.size ? `${(proof.size / 1024 / 1024).toFixed(2)} MB` : 'Payment document'}</small></span><ArrowDownToLine size={16} /></a>{proof.mime.startsWith('image/') && <img className="payment-proof-image" src={proof.url} alt="Payment confirmation" />}</div>)}</section>;
}

async function readPaymentProof(file) {
  if (!file?.size) return null;
  if (file.size >= MAX_PAYMENT_PROOF_BYTES) throw new Error('Payment proof must be less than 10 MB.');
  const mime = paymentProofMime(file.name);
  if (!mime) throw new Error('Use a PDF, image, Word, Excel, CSV or TXT file.');
  const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('The payment proof could not be read.')); reader.readAsDataURL(file); });
  return { filename: file.name, data: `data:${mime};base64,${data.slice(data.indexOf(',') + 1)}` };
}

function PaymentForm({ request, busy, onPreparing, onError, onBack, onSubmit }) {
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget; const fields = Object.fromEntries(new FormData(form)); const file = form.elements.proof.files[0];
    onError(''); onPreparing(true);
    try { fields.proof = await readPaymentProof(file); await onSubmit(fields); }
    catch (error) { onError(error.message); }
    finally { onPreparing(false); }
  }
  return <form onSubmit={submit}><div className="action-context"><strong>{request.supplier} · {money(request.amount)}</strong><p>{request.paymentOption === 'UPI' ? `UPI: ${request.upiId}` : `Account: ${request.account} · IFSC: ${request.ifsc}`}<br />Beneficiary: {request.beneficiary}</p>Record the transfer after paying the supplier.</div><fieldset disabled={busy}><div className="form-grid"><Field label="UTR / bank transaction reference" name="utr" minLength={4} required wide /><Field label="Payment date" name="date" type="date" defaultValue={today()} max={today()} required /><Field label="Payment method" name="method" defaultValue={request.paymentOption === 'UPI' ? 'UPI' : 'NEFT'}>{['NEFT', 'RTGS', 'IMPS', 'UPI', 'Bank transfer'].map(method => <option key={method}>{method}</option>)}</Field><Field label="Payment screenshot or document (optional)" name="proof" type="file" accept={PAYMENT_PROOF_ACCEPT} onChange={() => onError('')} wide /><p className="payment-proof-hint wide">PDF, images, Word, Excel, CSV or TXT. Less than 10 MB.</p><Field label="Payment remarks" name="remarks" multiline wide /></div><label className="confirm-check"><input type="checkbox" required />I have verified the invoice and completed this payment.</label></fieldset><div className="form-actions"><Button type="button" variant="ghost" disabled={busy} onClick={onBack}>Back</Button><Button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Mark as paid & notify'}</Button></div></form>;
}

async function readAttachment(file) {
  if (!file?.size) return null;
  if (file.size > 1.5 * 1024 * 1024) throw new Error('Each file must be 1.5 MB or smaller.');
  if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Attach a PDF, PNG, JPEG or WebP file.');
  const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('The file could not be read.')); reader.readAsDataURL(file); });
  return { filename: file.name, data };
}
function RequestForm({ onSubmit, onError, onClose, busy }) {
  const [option, setOption] = useState('UPI'); const [reading, setReading] = useState(false); const disabled = busy || reading;
  async function submit(e) {
    e.preventDefault(); const form = e.currentTarget; setReading(true);
    try { const fields = Object.fromEntries(new FormData(form)); fields.invoice = await readAttachment(form.elements.invoice.files[0]); fields.qr = await readAttachment(form.elements.qr.files[0]); await onSubmit(fields); } catch (error) { onError(error.message); } finally { setReading(false); }
  }
  return <form onSubmit={submit}><fieldset disabled={disabled}><section className="form-section"><h3><span>01</span>Supplier & invoice</h3><div className="form-grid"><Field label="Supplier / vendor name" name="supplier" required placeholder="Registered supplier name" /><Field label="Supplier WhatsApp number (optional)" name="supplierPhone" type="tel" autoComplete="tel" placeholder="+91 98765 43210" /><Field label="Supplier GSTIN" name="gstin" placeholder="15-character GSTIN" maxLength={15} pattern="[0-9]{2}[A-Za-z0-9]{13}" required /><Field label="Invoice number" name="invoiceRef" required placeholder="As printed on the invoice" /><Field label="Invoice amount (₹)" name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" /><Field label="Payment required by" name="dueDate" type="date" /><Field label="Upload invoice / invoice screenshot (optional)" name="invoice" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" /></div></section><section className="form-section"><h3><span>02</span>How should the supplier be paid?</h3><div className="form-grid"><Field label="Payment option" name="paymentOption" value={option} onChange={e => setOption(e.target.value)}><option>UPI</option><option>Bank transfer</option></Field><Field label="Beneficiary / account holder name" name="beneficiary" required />{option === 'UPI' ? <Field label="Supplier UPI ID" name="upiId" required placeholder="supplier@bank" wide /> : <><Field label="Bank account number" name="account" inputMode="numeric" required /><Field label="IFSC" name="ifsc" required maxLength={11} /><Field label="Bank name" name="bankName" wide /></>}<Field label="Payment QR (optional)" name="qr" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" wide /><Field label="Product details / request notes" name="remarks" multiline wide placeholder="What was procured? Anything the admin needs to know?" /></div></section></fieldset><div className="form-note"><FileCheck2 size={17} />Optional attachments: PDF or images, up to 1.5 MB each.</div><div className="form-actions"><Button type="button" variant="ghost" disabled={disabled} onClick={onClose}>Cancel</Button><Button className="primary-button" disabled={disabled}>{disabled ? 'Submitting…' : 'Send request & notify admin'}<ArrowRight /></Button></div></form>;
}
