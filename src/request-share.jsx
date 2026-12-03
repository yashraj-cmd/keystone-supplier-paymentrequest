import { useEffect, useState } from 'react';
import { ArrowDownToLine, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { money } from '@/lib/format';

export function PaymentProofShare({ request, requestId, documents, disabled, compact = false }) {
  const attachments = documents.filter(d => d.requestId === requestId);
  const proof = attachments.find(d => d.kind === 'payment-proof') || attachments.find(d => d.kind === 'invoice') || attachments.find(d => d.kind === 'qr');
  const isPaymentProof = proof?.kind === 'payment-proof';
  const [state, setState] = useState({ file: null, loading: true, unavailable: false, error: '' });
  const [sharing, setSharing] = useState(false);
  useEffect(() => {
    if (!proof) return;
    if (!navigator.share || !navigator.canShare) { setState({ file: null, loading: false, unavailable: true, error: '' }); return; }
    let live = true; const controller = new AbortController();
    setState({ file: null, loading: true, unavailable: false, error: '' });
    // Prepare before the click so the native file share retains user activation.
    fetch(proof.url, { credentials: 'same-origin', signal: controller.signal, cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error('Payment proof could not be loaded.'); return response.blob(); })
      .then(blob => {
        const file = new File([blob], proof.filename, { type: proof.mime || blob.type });
        const supported = navigator.canShare({ files: [file] });
        if (live) setState({ file: supported ? file : null, loading: false, unavailable: !supported, error: '' });
      })
      .catch(e => { if (live && e.name !== 'AbortError') setState({ file: null, loading: false, unavailable: true, error: 'Could not prepare the file. Download it below.' }); });
    return () => { live = false; controller.abort(); };
  }, [proof?.id]);
  async function share() {
    if (!state.file || disabled || sharing) return;
    setSharing(true); setState(current => ({ ...current, error: '' }));
    try {
      // The payload is the actual file only: no request URL, UTR or summary text.
      await navigator.share({ files: [state.file] });
    } catch (e) {
      if (e.name !== 'AbortError') setState(current => ({ ...current, unavailable: true, error: 'File sharing could not open. Download and attach the proof in WhatsApp.' }));
    } finally { setSharing(false); }
  }
  if (!proof) return <RequestSummaryShare request={request} disabled={disabled} compact={compact} />;
  if (compact) return <div className="row-share" onClick={event => event.stopPropagation()}>{state.unavailable ? <Button asChild variant="outline" size="sm"><a href={proof.url} download={proof.filename} aria-label={`Download document to share ${requestId}`} title="Download and attach this file in WhatsApp"><ArrowDownToLine size={15} />Download to share</a></Button> : <Button variant="outline" size="sm" aria-label={`Share ${requestId}`} title="Share the attached document" disabled={disabled || state.loading || sharing || !state.file} onClick={share}><Share2 size={15} />{state.loading ? 'Preparing…' : sharing ? 'Sharing…' : 'Share'}</Button>}{state.error && <span role="alert" className="payment-file-share-error">{state.error}</span>}</div>;
  return <div className="payment-file-share"><div className="payment-file-share-actions">{!state.unavailable && <Button variant="outline" size="sm" disabled={disabled || state.loading || sharing || !state.file} onClick={share}><Share2 size={15} />{state.loading ? 'Preparing file…' : sharing ? 'Sharing…' : (isPaymentProof ? 'Share payment proof' : 'Share request document')}</Button>}<Button asChild variant={state.unavailable ? 'outline' : 'ghost'} size="sm"><a href={proof.url} download={proof.filename} aria-label={isPaymentProof ? 'Download payment proof' : 'Download request document'}><ArrowDownToLine size={15} />{state.unavailable ? (isPaymentProof ? 'Download payment proof' : 'Download request document') : 'Download'}</a></Button></div><p className="payment-file-share-hint">{state.unavailable ? 'Download the file and attach it in WhatsApp.' : 'Choose WhatsApp in the sharing menu.'}</p>{state.error && <p className="payment-file-share-error" role="alert">{state.error}</p>}</div>;
}

function RequestSummaryShare({ request, disabled, compact }) {
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(false);
  const text = [`Payment request ${request.id}`, `Supplier: ${request.supplier}`, `Invoice: ${request.invoiceRef}`, `Amount: ${money(request.amount)}`, `Status: ${request.status}`, request.payment?.utr && `UTR: ${request.payment.utr}`].filter(Boolean).join('\n');
  async function share() {
    setSharing(true); setError('');
    try { await navigator.share({ text }); }
    catch (e) { if (e.name !== 'AbortError') setError('Sharing could not open. Use WhatsApp below.'); }
    finally { setSharing(false); }
  }
  const whatsapp = <Button asChild variant="outline" size="sm"><a aria-label={`Share ${request.id} on WhatsApp`} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><Share2 size={15} />{compact ? 'Share' : 'Share on WhatsApp'}</a></Button>;
  if (compact) return <div className="row-share" onClick={event => event.stopPropagation()}>{navigator.share && !error ? <Button variant="outline" size="sm" aria-label={`Share ${request.id}`} disabled={disabled || sharing} onClick={share}><Share2 size={15} />{sharing ? 'Sharing…' : 'Share'}</Button> : whatsapp}{error && <span role="alert" className="payment-file-share-error">{error}</span>}</div>;
  return <div className="payment-file-share"><div className="payment-file-share-actions">{navigator.share && !error ? <Button variant="outline" size="sm" disabled={disabled || sharing} onClick={share}><Share2 size={15} />{sharing ? 'Sharing…' : 'Share request'}</Button> : whatsapp}</div><p className="payment-file-share-hint">No document attached. Share the request summary.</p>{error && <p role="alert" className="payment-file-share-error">{error}</p>}</div>;
}
