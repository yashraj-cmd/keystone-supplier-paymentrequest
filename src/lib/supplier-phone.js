export function normalizeSupplierPhone(value) {
  const phone = String(value || '').trim().replace(/[\s()-]/g, '');
  if (/^[6-9]\d{9}$/.test(phone)) return '+91' + phone;
  if (/^91[6-9]\d{9}$/.test(phone)) return '+' + phone;
  if (/^\+[1-9]\d{7,14}$/.test(phone)) {
    if (phone.startsWith('+91') && !/^\+91[6-9]\d{9}$/.test(phone)) return null;
    return phone;
  }
  return null;
}
