import { createHash, randomUUID } from 'node:crypto';
import { MAX_PAYMENT_PROOF_BYTES, paymentProofMime } from '../src/lib/payment-proof.js';
import { HttpError } from './http-error.js';

export function paymentProofOf(input) {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'Choose a payment screenshot or document.');
  const filename = String(input.filename || '').trim().slice(0, 200);
  const mime = paymentProofMime(filename);
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(input.data || '');
  if (!mime || !match || match[1] !== mime) throw new HttpError(400, 'Use a PDF, image, Word, Excel, CSV or TXT file.');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) throw new HttpError(400, 'The payment proof file is empty.');
  if (buffer.length >= MAX_PAYMENT_PROOF_BYTES) throw new HttpError(413, 'Payment proof must be less than 10 MB.');
  const prefix = buffer.subarray(0, 8);
  let valid = false;
  if (mime === 'application/pdf') valid = buffer.subarray(0, 5).toString() === '%PDF-';
  else if (mime === 'image/png') valid = prefix.equals(Buffer.from([137,80,78,71,13,10,26,10]));
  else if (mime === 'image/jpeg') valid = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  else if (mime === 'image/webp') valid = buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
  else if (mime === 'image/gif') valid = ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString());
  else if (mime === 'application/msword' || mime === 'application/vnd.ms-excel') valid = prefix.equals(Buffer.from([208,207,17,224,161,177,26,225]));
  else if (mime.includes('openxmlformats')) valid = buffer.subarray(0, 4).equals(Buffer.from([80,75,3,4]));
  else if (mime.startsWith('text/')) valid = !buffer.includes(0);
  if (!valid) throw new HttpError(400, 'The payment proof does not match its file type.');
  return { id: randomUUID(), filename, data: input.data, kind: 'payment-proof', mime, size: buffer.length, hash: createHash('sha256').update(buffer).digest('hex') };
}
