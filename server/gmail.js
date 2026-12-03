// Server-only Gmail delivery, matching Team Portal's OAuth refresh-token setup.
export function createGmailSender(env = process.env, fetchImpl = fetch) {
  let token = null;
  async function send({ to, code }) {
    if (!['GMAIL_OAUTH_CLIENT_ID', 'GMAIL_OAUTH_CLIENT_SECRET', 'GMAIL_OAUTH_REFRESH_TOKEN', 'GMAIL_SENDER_EMAIL'].every(k => env[k])) throw new Error('Gmail OTP delivery is not configured.');
    if (/[\r\n]/.test(to + env.GMAIL_SENDER_EMAIL)) throw new Error('Invalid email header.');
    if (!token || token.expires <= Date.now()) {
      const response = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GMAIL_OAUTH_CLIENT_ID, client_secret: env.GMAIL_OAUTH_CLIENT_SECRET, refresh_token: env.GMAIL_OAUTH_REFRESH_TOKEN, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Gmail token exchange failed.');
      const data = await response.json(); token = { value: data.access_token, expires: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000 };
    }
    const raw = Buffer.from([`From: ${env.GMAIL_SENDER_EMAIL}`, `To: ${to}`, 'Subject: Your Liwip Supplier Payments login code', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', '', `Your login code is ${code}. It expires in 5 minutes. Do not share this code.`].join('\r\n')).toString('base64url');
    const response = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ raw }), signal: AbortSignal.timeout(20000) });
    if (!response.ok) { token = null; throw new Error('Gmail could not deliver the login code.'); }
  }
  return { send };
}
