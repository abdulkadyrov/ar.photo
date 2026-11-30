# Selectel SMTP for KHANZAMA

The application uses GoTrue email delivery. SMTP credentials belong only in the authentication server's protected runtime configuration, never in `VITE_*`, Git, public HTML, browser storage, or a frontend bundle. This document does not contain credentials and does not establish that delivery has been verified.

## Server configuration

Set the provider-issued host, port, login and password in the running GoTrue service using its server variables:

- `GOTRUE_SMTP_HOST`, `GOTRUE_SMTP_PORT`
- `GOTRUE_SMTP_USER`, `GOTRUE_SMTP_PASS`
- `GOTRUE_SMTP_ADMIN_EMAIL` — the verified sender address
- `GOTRUE_SMTP_SENDER_NAME=KHANZAMA`
- `GOTRUE_SITE_URL=https://khanzama.ru/ar.photo/` — preserve the trailing slash.

Use the port and TLS settings supplied by the provider for this service. If the deployment uses unprefixed `SMTP_*` values as Compose inputs, verify that they map to the corresponding GoTrue variables. Do not print the resolved configuration or secrets in logs. Preserve existing redirect allowlists and MFA settings.

Configure custom email templates in GoTrue:

- `GOTRUE_MAILER_TEMPLATES_CONFIRMATION=https://khanzama.ru/ar.photo/auth-email/confirmation.html`
- `GOTRUE_MAILER_TEMPLATES_RECOVERY=https://khanzama.ru/ar.photo/auth-email/recovery.html`

Both URLs must serve the actual HTML template publicly, without an authentication redirect or SPA fallback. Deploy and check them before enabling email delivery.

## Recovery contract — mandatory

The recovery template deliberately uses:

```text
{{ .SiteURL }}recover-access#token_hash={{ .TokenHash }}
```

Do not replace it with `{{ .ConfirmationURL }}`, a GoTrue `/verify` URL, or a token in the query string. The browser opens a password form; merely loading the URL must not consume the token, create a recovery session or change a password. Email security scanners can follow GET links before the recipient does.

`UpdatePasswordRoute` reads the token from the fragment. It calls `verifyOtp({ token_hash, type: "recovery" })` only after the user submits a valid new password, then calls `updatePassword`. The fragment is removed after verification. Test expired links, repeated submission, MFA accounts and interrupted requests without weakening those controls.

The confirmation template uses `{{ .ConfirmationURL }}` for the normal signup-confirmation flow. Do not apply the recovery fragment contract to signup confirmation.

## DNS and verification

Preserve Beget authorization and unrelated DNS records. The original `redirect=beget.com` is represented by `include:beget.com -all` alongside the provider-issued Selectel include, so both senders remain authorized. The resulting single SPF record is `v=spf1 include:spf.mail.selcloud.ru include:beget.com -all`. Do not add a second SPF record or remove an existing sender. Preserve MX, existing DKIM and DMARC; add only the provider-issued verification/DKIM records required for the sender.

Before setting `VITE_AUTH_EMAIL_ENABLED=true`, verify real delivery to a controlled mailbox and inspect SPF/DKIM/DMARC results. Confirm the Russian sender/template, signup confirmation, password recovery and unchanged-password behavior when a recovery link is only opened. A successful SMTP connection or API response alone is not delivery proof. Keep the flag `false` until these checks pass, then rebuild/deploy the frontend with the enabled flag and check the visible signup/recovery flows.

Record delivery and deployment evidence separately without recording tokens, full recovery URLs, passwords or mailbox contents. If delivery fails, keep public email actions disabled and diagnose server/provider logs without changing existing working account access.
