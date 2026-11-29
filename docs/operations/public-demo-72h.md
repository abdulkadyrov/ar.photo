# Public demo trial

Migration: `20261129184503_public_demo_72h.sql`.

New confirmed self-service accounts receive `demo_72h`, with one consumable creation and a private trial ledger. Existing accounts, including old `trial` accounts, are not migrated. No user-editable metadata determines eligibility. A retry of bootstrap returns the existing account. Work deletion and closing an account do not reset eligibility.

The clock starts at the first `ready` (or first `published`) transition and lasts exactly 72 hours. Pending upload/processing time does not consume it. The immutable private ledger overrides publication expiry supplied by clients. Reprocessing does not restart it. A row lock serializes competing creates; the existing photo-credit wallet remains authoritative as well.

Owner RPC `get_account_demo_status(p_account_id uuid)` returns JSON:

- `eligible`, `isDemo`: true for an assigned, non-upgraded trial. A consumed trial remains assigned; callers must also check `itemId` before offering creation.
- `itemId`, `readyAt`, `expiresAt`: nullable before allocation/processing. `itemId` remains after deletion.
- `expired`, `upgraded`: booleans.

The RPC requires account membership; historical/nontrial accounts return false flags and null identifiers. The owner can read an expired trial via this RPC. Do not call `bootstrap_quick_start_workspace` to inspect an expired trial: workspace writes are blocked by existing subscription permissions.

Service-only `get_public_demo_metadata(p_public_slug text)` returns `{isDemo, expiresAt, expired, upgraded}` for an existing published/public demo work, including an expired one, and `{}` for unknown/private/deleted work. The manifest endpoint must use this for expiry-specific messaging and branding, and cap signed media TTL to the remaining deadline. `get_public_ar_manifest_source` retains its exact return signature and independently denies expired trial access, even if a subscription expiration/grace date was later extended without changing its base plan.

Upgrading through the existing trusted base-subscription assignment marks the ledger upgraded, clears the trial-enforced work expiry, retains the same slug and QR, and returns `isDemo=false`. Credit-only addons do not remove demo branding or trial expiry. No payment provider is introduced. No automatic media deletion is introduced; a separate retention/reminder policy is needed before promising a removal deadline.

Verification: run `supabase db reset`, `supabase db lint --local --schema public,private --level error --fail-on error`, and `supabase test db --local supabase/tests`. Tests cover bootstrap idempotency, one-work quota, direct client expiry tampering, cross-account access, delayed timer, reprocessing, authoritative expiry, same-QR upgrades and no refund after deletion/account closure. Local Docker is unavailable in the current agent environment; CI database verification is required before publication.
