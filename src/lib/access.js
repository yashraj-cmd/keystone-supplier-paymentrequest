export const P = Object.freeze({
  CREATE: 'supplier-payment.create', READ_SELF: 'supplier-payment.read.self',
  READ_ALL: 'supplier-payment.read.all', PAY: 'supplier-payment.pay',
  ACCESS_MANAGE: 'access.manage',
});
export const has = (user, permission) => user?.permissions?.includes(permission) === true;
