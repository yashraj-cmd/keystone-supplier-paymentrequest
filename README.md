# Liwip Supplier Payments · V1

React 19 · Vite 8 · JSX · React Router 7 · Tailwind 4 · shadcn/ui. Axis's design tokens, light/dark theme and shared UI components.

## Independent authentication and access

This portal follows Team Portal's authentication/RBAC **pattern**, with its own database, users, roles, permissions and sessions. It does not connect to Team Portal or inherit any Team Portal account's access.

**First Super Admin: `yashraj@keystonecommerce.in`.** Migration `002_independent_access.sql` creates this active account and assigns the Super Admin role. There is no password or fixed local OTP. Request a real email code on the login screen, then enter the code delivered by Gmail.

The initial seed runs once through the migration ledger; restarting or rerunning migrations does not recreate users or restore revoked grants.

Click your profile icon, then open **Team admin** or **Access control** to:

- Add registered users and assign one or more roles.
- Edit names, change role assignments, activate/deactivate accounts.
- Create custom roles and edit their permissions.

The built-in Super Admin role is protected. The final active access administrator cannot be demoted or deactivated. Deactivation revokes that user's sessions; permission changes are rechecked on the next API request. No role name alone grants authority, and there is no self-signup.

| Initial role | Permissions |
| --- | --- |
| Super Admin | All payment capabilities and user/role administration |
| Payment Admin | Submit requests, view all requests, record UTRs, reject requests |
| Procurement Member | Submit invoices and view own requests/documents |
| Finance Viewer | Read team payment requests |

Permissions are `supplier-payment.create`, `supplier-payment.read.self`, `supplier-payment.read.all`, `supplier-payment.pay`, and `access.manage`.

## Local setup

```sh
pnpm install --frozen-lockfile
# Copy .env.example to .env and fill server settings, unless already configured.
pnpm db:migrate
pnpm dev
```

Open http://localhost:3101. The configured local Docker database is separate from every other app's data. `DATABASE_URL` points only at this portal's database. The app does not require or read `TEAM_DATABASE_URL` or `TEAM_PORTAL_ORIGIN`.

Required server settings: `DATABASE_URL`, `SESSION_SECRET` (32+ random characters), `APP_ORIGIN`, and Gmail's `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, `GMAIL_OAUTH_REFRESH_TOKEN`, `GMAIL_SENDER_EMAIL`. Existing Gmail credentials are preserved during setup. Never prefix secrets with `VITE_`.

OTPs are cryptographically generated, hashed at rest, expire in five minutes and can be used once. Resends have a 30-second cooldown; five incorrect attempts lock a code. IP/email rate limits persist in PostgreSQL. Opaque session tokens are hashed server-side; cookies are HttpOnly/SameSite and Secure in production. Sessions last 30 days, and logout revokes the session.

## V1 payment flow

1. Procurement enters the supplier, optional WhatsApp number and required 15-character GSTIN, invoice number, amount and payment details: UPI or bank account/IFSC. The invoice upload and payment QR are optional.
2. Admin receives an in-app notification, reviews the request, and accepts or rejects it. The member sees the updated status and receives an acceptance/rejection notification.
3. Admin transfers money externally, records its date/method/UTR, and can attach a payment screenshot or document strictly smaller than 10 MB. The request becomes **Paid**. The requester receives a notification, sees the UTR, and can view or download the payment proof from their own request detail.

Notifications refresh every 15 seconds while open. Gmail is used only for login codes; notifications are in-app. The app records payments; it does not send money.

Duplicate normalized supplier invoices and byte-identical invoice uploads are checked across all members, including paid requests. UTRs cannot be reused and paid requests cannot be paid/recorded again. The same payment QR may be used for different invoices. There is no OCR, so manually altered screenshots or identities still require admin verification. A rejected request can be corrected and resubmitted.

Users see only records allowed by their permissions. Server-side checks protect mutations, document downloads and Access Control. PostgreSQL locks serialize workspace mutations and access changes. Supplier invoice/QR attachments remain PDF/PNG/JPEG/WebP, max 1.5 MB each. Admin payment proofs support PDF, PNG/JPEG/WebP/GIF, Word, Excel, CSV and TXT, strictly smaller than 10 MB. Proofs are saved atomically with the UTR/payment state and downloaded through the same ownership-checked endpoint. Attachments are stored in the workspace JSON document for v1. Old browser-demo localStorage records are not imported.

## Check and deploy

```sh
pnpm test
pnpm build
pnpm start
```

Production needs its own PostgreSQL database, `NODE_ENV=production`, HTTPS `APP_ORIGIN`, verified database TLS if applicable, and Gmail settings. Run migrations before starting. Vercel routing is included; serving only the static `dist/` folder is insufficient because auth and payments require the Node API. Gmail delivery must be verified with valid credentials.

To run isolated database integration tests, explicitly set `PAYMENT_TEST_DATABASE_URL` to a disposable/local database. These tests create and remove a uniquely named test schema; they do not alter the portal's normal schema or send emails.


Payment-proof uploads use the Node API with a bounded request body large enough for base64-encoded files below 10 MB. Hosting platforms with a smaller hard request limit need a direct object-storage upload path before this file size is enabled there.

Payment proof sharing sends the actual screenshot/document file through the device’s native file-sharing menu. The user chooses WhatsApp; no request link, UTR or summary text is included in the share payload. Devices without file-sharing support offer a download for manual attachment. Browsers cannot force a specific native share target.

Every request, including future requests and all statuses, has sharing in its detail view. The attachment preference is payment proof, then supplier invoice, then payment QR. Attached documents are shared as actual files. Requests without attachments share a brief supplier/invoice/amount/status summary, with a WhatsApp fallback when native sharing is unavailable.

## Supplier WhatsApp notifications in production

Set `NODE_ENV=production`, `WHATSAPP_ENABLED=true`, `AISENSY_API_KEY` and `AISENSY_PAYMENT_CAMPAIGN` to enable supplier notifications after recording a payment. Local development never sends these messages. Use a live AiSensy campaign with an approved template containing five body parameters, in order: supplier name, invoice reference, formatted amount, UTR and payment date. Indian ten-digit mobile numbers normalize to +91; international numbers require a country code.

For receipts, configure approved image/document campaigns in `AISENSY_PAYMENT_IMAGE_CAMPAIGN` and `AISENSY_PAYMENT_DOCUMENT_CAMPAIGN`, with the same five body parameters and the appropriate media header. Set `PUBLIC_APP_URL` to the public HTTPS app origin and use a secret of at least 32 characters in `WHATSAPP_MEDIA_SECRET` (or reuse `SESSION_SECRET`). The provider receives a signed receipt URL valid for one hour. It grants access to that paid request's proof only. Without a suitable media campaign/public URL, the text summary is sent instead.

Delivery jobs are saved with the payment. The Node server retries every 15 seconds with backoff, up to five attempts. On serverless hosting, schedule authenticated GET requests to `/api/jobs/supplier-whatsapp` with `Authorization: Bearer <WHATSAPP_JOBS_SECRET>` to process queued retries. A successful provider submission is shown as Submitted to AiSensy; delivery confirmation is not implemented. A provider timeout can cause a notification retry; payment recording remains protected against duplicates. Existing requests without a number remain payable and show No number on request.
