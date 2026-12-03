export const MAX_PAYMENT_PROOF_BYTES = 10 * 1024 * 1024;
export const PAYMENT_PROOF_TYPES = Object.freeze({
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv', txt: 'text/plain',
});
export const PAYMENT_PROOF_ACCEPT = Object.keys(PAYMENT_PROOF_TYPES).map(ext => '.' + ext).join(',');
export const paymentProofMime = filename => PAYMENT_PROOF_TYPES[String(filename).split('.').pop().toLowerCase()];
