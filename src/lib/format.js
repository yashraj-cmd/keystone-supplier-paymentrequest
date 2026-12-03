export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value || 0);
export const emptyDB = () => ({ version: 1, requests: [], documents: [], audit: [], notifications: [] });
export function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportCSV(requests) {
  const rows = [['Request', 'Supplier', 'Invoice', 'Amount', 'Status', 'Raised by', 'UTR', 'Paid on'], ...requests.map(r => [r.id, r.supplier, r.invoiceRef, r.amount, r.status, r.createdByName, r.payment?.utr, r.payment?.date])];
  const cell = value => `"${String(value ?? '').replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`;
  download('\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n'), `payment-requests-${today()}.csv`, 'text/csv;charset=utf-8');
}
