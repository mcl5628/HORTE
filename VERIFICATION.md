# Notification bell and sidebar badges — verification

Release: 12 December 2026. Built on the Weekly Drafts release.

## Checks completed for this release

- `npm test`: **157 tests passed** — 114 domain, food, attention and draft tests plus 43 authenticated SQLite/API tests; no failed or skipped tests.
- `npm run build`: passed, including the complete production TypeScript check, with Next.js 16.5.1 and Node.js 24.24.0.
- Independent source review covered shared-feed mapping, record counts, unchanged countdown expiry, account/mode/role separation, zero-count hiding, distinct earlier drafts and approved balances, accessible labels, and desktop/mobile sidebar markup.
- The sidebar reuses the existing feed instead of starting another polling process. A signature check publishes only changed badge values; unchanged countdown ticks do not update the parent workspace.

The existing regression suite was reused for this display change. No database, API mutation, wage-rate or approval-policy changes are included. Current badge counts use the original visibility function and server-adjusted time. The live HTTP/restart checks documented for the preceding Weekly Drafts release were not repeated for this display-only change.

## Verification limits

Interactive browser testing and native Windows testing were not performed here. The environment has no executable Chromium browser. Consequently the actual bell appearance, pointer interactions, screen-reader output and phone/tablet geometry were not visually verified in a running browser. Responsive styles and the shared mobile navigation are included, and the production compilation passed.

Reminders remain in-app reminders while HORTE is open. This update does not add closed-browser push, WhatsApp, email or SMS delivery. The source ZIPs exclude databases, uploads, accounts, passwords, installed dependencies and build caches.
