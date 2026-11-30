# Bloggers and manual referral accounting

The affiliate role is independent of the customer's subscription. A blogger uses an ordinary account and its normal creation credits. No new administrator privileges, package credits, payment processor, bank transfer or automatic payout is introduced.

## Attribution

Links carry `?ref=<code>`. Signup must pass `options.data.referral_code` and `registration_source: 'self_service'` to Auth. The auth-user INSERT trigger validates an active partner and captures the first referral in a private table. The accounts INSERT trigger consumes this once for that user's first account. Later metadata edits, repeated bootstrap, extra workspaces and self-referral do not change attribution. Invalid or paused codes do not stop normal registration. Existing users are not retroactively attributed.

Codes are lowercase ASCII, 3–40 characters, `[a-z0-9][a-z0-9_-]{2,39}`. A partner's code and account identity cannot be changed after creation, preserving already shared links. Name, rate and active status can be edited. One partner per account/owner.

## Operator workflow

1. Create or select the blogger's existing customer account.
2. Enable the partner with a personal code and agreed commission percentage (stored in basis points, 100 = 1%). No default commercial rate is assumed.
3. After personally confirming a real subscription payment from an attributed account, record its amount in kopeks, actual payment date and unique receipt/reference. Grant the purchased package through the existing subscription UI separately.
4. Correct a mistaken entry by voiding it with a reason before the month has been settled; add its replacement with a different receipt and request ID. Historical amounts and commission rates remain auditable.
5. After a calendar month closes in Europe/Moscow and the actual external payment to the blogger has happened, mark that month paid with a payout reference. This is bookkeeping, not a transfer of money. The server locks that month against further additions/voids to prevent changing an already paid total. Late corrections after settlement require a separately reviewed accounting procedure; the first release deliberately provides no silent reopening.

Payment amount is 1–1,000,000,000,000 kopeks. Commission is rounded down to whole kopeks using the rate at entry time; later rate edits do not rewrite it. Future payments or payments before the referral registration date are rejected. Pausing a partner only stops attribution of new signups. Payments from already attributed customers remain recordable. A client-generated UUID makes retries idempotent; reusing that UUID with changed data is rejected. A unique payment reference also prevents accidental double entry with another UUID. Month settlement is idempotent for the same reference and expected amount and serialized with all partner financial mutations. It compares the amount the operator reviewed with the current total while holding the partner lock; a changed total requires a fresh review, never a silent larger or smaller marked payout.

## JSON RPC contract

All admin methods use the existing `private.require_admin_mfa()` policy and automatic admin audit. All public functions revoke default PUBLIC/anon execution. Browser roles have no direct table grants. Five private tables have RLS enabled without client policies.

- `admin_get_referrals()` returns `{partners, referrals, payments, months}`.
- `get_my_referrals()` returns `{partner, months}` for the active account's actual owner; otherwise `{partner:null,months:[]}`. It never includes referred customer names, emails, individual payments or their references. Monthly payout references belong to the partner and are visible to that partner.
- `admin_upsert_referral_partner(p_account_id uuid,p_name text,p_code text,p_rate_bps integer,p_is_active boolean)` returns a partner.
- `admin_record_referral_payment(p_account_id uuid,p_amount_kopeks bigint,p_paid_on date,p_reference text,p_request_id uuid)` returns `{id}`.
- `admin_void_referral_payment(p_payment_id uuid,p_reason text)` returns `{id}`.
- `admin_settle_referral_month(p_partner_id uuid,p_month date,p_reference text,p_expected_amount_kopeks bigint)` returns `{id}`. Month is its first day, `YYYY-MM-01`.

Partner: `id, accountId, accountName, name, code, rateBps, isActive, createdAt, referralCount`.
Referral: `accountId, accountName, partnerId, createdAt`.
Payment: `id, partnerId, accountId, accountName, amountKopeks, commissionKopeks, rateBps, paidOn, reference, voidedAt`.
Month: `partnerId, month, revenueKopeks, commissionKopeks, paymentCount, paidAt, payoutReference`.

## Verification

`supabase/tests/210_blogger_referrals.test.sql` is transactional and self-contained. It exercises anonymous/ordinary/admin/MFA boundaries, private grants/RLS, first-signup-only attribution, metadata tampering, duplicate workspaces, private partner reporting, integer commission/rate snapshots, UUID retry, duplicate receipt, invalid dates/amounts, correction, closed-month and settlement invariants, pause behavior and audit deduplication. Run on an isolated database with the migration applied; all fixtures roll back. Deployment and device/browser verification are separate checks.
