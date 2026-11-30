# KHANZAMA customer journey check — 2026-11-30

## Live application checks before the referral release

Performed through the application's real browser controls, using existing local media. No external cropping/transcoding or backend record seeding was substituted for the customer editor.

- Existing signed-in studio cabinet: created two isolated `[QA 30.11]` works.
- Flower pair: cropped photograph to 1:1, matched video ratio, trimmed 1–8 seconds, split at 4 seconds and removed second segment. Published in 27 seconds. Saved video inspected in the page: 720×720, 3 seconds, readyState 4, no media error.
- Portrait pair: selected a different photo and a 23.5 MB video, trimmed to 2–12 seconds through the editor. Published in 70 seconds. Saved video: 1080×608, 10 seconds, readyState 4, no media error.
- Created a separately labelled four-copy New Year postcard batch. Transferred one copy to the existing test shop; stock and transfer history updated.
- Downloaded the real A4 four-up PDF through the print dialog. Poppler verified one A4 page; rendered inspection showed four complete postcards and distinct QR codes. Decoded the first QR from that downloaded PDF to enter the buyer flow.
- Buyer flow: four-digit shop code accepted. A previously supplied approximately 29 MB montage was automatically compressed by the application to approximately 3 MB / 29 seconds, uploaded, processed and saved.
- At 390 px the buyer page had no horizontal overflow. Saving opened the AR viewer; opening the original postcard QR again redirected to the viewer without reopening editing controls.

## Boundaries

- These editor/media checks used the existing account. A NEW account journey remains pending: admin creation sends an email invitation, the existing Outlook recipient is still suppressed after a Selectel delivery rejection, and another test email was requested. No authentication requirements were bypassed.
- Selectel support replied that shared-pool IP blocklisting can happen and proposed retrying later or a separately priced dedicated sender. They did not confirm the delivery issue fixed. No new paid service was ordered and public registration was not enabled.
- Browser viewer entry is not proof of physical iPhone recognition, lens stability or tracking quality. No tracking mathematics changed in this release.
- Test creations consume ordinary account creation credits; no refund or entitlement bypass was used.

## Referral implementation checks

- 45 transactional pgTAP assertions passed on the isolated rehearsal database; fixtures rolled back.
- 550 unit/component tests passed; typecheck, production build, bundle/security/metadata checks passed. ESLint passed on tracked source plus the new TypeScript files (excluding unrelated untracked caches).
- Independent code review identified and verified fixes for stale payout amounts, paused-partner renewal bookkeeping, and Moscow calendar boundaries.
- Commit, exact-SHA CI, deployment and live referral UI verification are reported separately after release.

## Live referral UI verification

The migration was applied transactionally after a verified custom-format database backup. Existing assets and the previous frontend release were retained. In the live administration UI, an explicitly labelled QA partner was attached to the operator's existing account with 0% and new invitations disabled. No fake payments, payouts or subscription grants were entered.

Verified account search, saving the inactive partner, personal-link generation and copying, the owner's own partner page, real zero/empty states, and the separate own-package link. Inspected desktop and narrow layouts: admin form at 319 px and partner page at 390 px, without horizontal document overflow. The final mobile layout was visually inspected after resize settled.

Two existing navigation E2E assertions required updating for the added menu item; both were rerun and passed locally, including keyboard focus trapping. Exact-SHA CI is still the release completion gate, independently of these live checks.
