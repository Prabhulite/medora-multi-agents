# Legacy feature migration

The target is workflow parity with the supplied `../webapp` tree. Code presence and a matching screen name do not establish business parity. `legacy-feature-parity.json` indexes all 3,999 XHTML sources (2,985 workflow screens and 1,014 shared/reference screens), with source hashes and provisional module mappings. Individual screen acceptance remains `not_verified` until its actions, calculations, permissions, reports and printouts are compared with the implemented workflow.

## Integrated foundation

- [x] Mount the 12 new backend modules in `backend/src/app.ts`.
- [x] Register 84 new entities through `backend/src/modules/feature-port/feature-port.entities.ts` and export their classes.
- [x] Register all 12 feature integration checks and a navigation/entity contract check.
- [x] Add 15 protected admin routes and sidebar links.
- [x] Add permission-protected certificates, optician, channelling and queue workspaces to the doctor portal.
- [x] Add persisted menu entries for dashboards and menu management through migration `1797200000000-FeaturePortNavigation.ts`.
- [x] Give pharmacists access to the ward issue page and medication lookup.
- [x] Preserve the feature menus during reseeding and include feature permissions when staff roles are first created. Regression checks verify that later reseeding preserves role customizations.
- [x] Apply the navigation/access migration to the local development database.
- [x] Run all 12 feature integration checks and the existing suite against a disposable database.
- [x] Build both frontend portals.
- [x] Check all 15 admin pages in headless Chrome: headings, tab loading, HTTP errors, JavaScript exceptions, mobile overflow.

The integration runner creates a uniquely named `medora_it_*` database, applies migrations, uses synthetic data, and drops only that disposable database afterward. Test traffic has a larger API rate-limit budget; production limits remain 180 requests/minute.

## Entry points

Admin routes: `/hr`, `/payroll`, `/stores`, `/credit-companies`, `/referral-partners`, `/memberships`, `/supplier-payments`, `/cash-management`, `/channelling`, `/doctor-payments`, `/queue-tokens`, `/optician`, `/medical-certificates`, `/inpatient-billing`, `/ward-requests`.

Queue display: `/queue-tokens/display/:code?` is permission protected and sits outside either portal shell. Doctor workspaces: `/doctor/medical-certificates`, `/doctor/optician`, `/doctor/channelling`, `/doctor/queue-tokens`, each protected by its feature permission.

## Remaining acceptance work

1. Review each workflow screen in the JSON inventory. Record the matching Medora route, acceptance criteria and an executable check; classify duplicates and shared reference components explicitly. Verify that the manifest covers every source path and update hashes when legacy references change.
2. Compare existing OPD, pharmacy, laboratory, inpatient, surgery, cashier and reporting workflows in detail. Add missing actions and reports to the owning modules, preserving current APIs. Verification: success, validation, state conflict, permissions, print/export and concurrency scenarios where balances change.
3. Complete known differences in the 12 ports: user/department pickers; overnight attendance and device imports; purchase-order matching and return reversals; payment-method and item-level membership restrictions; agent/courier workflows; configurable refund methods and optical appointments; additional print layouts and historical reversal reporting.
4. Review cross-module financial reconciliation: credit-company settlements vs invoice payments, supplier voucher reservations vs direct supplier payments, membership discount application and inpatient final invoices. Use existing transaction managers and lock ordering; require regression checks for existing direct payment endpoints and no double allocation or settlement.
5. Review portal/mobile/kiosk and pharmacy-wholesale sources, which currently have no individually verified equivalents. Implement authentication and patient ownership checks before exposing patient data. Keep generic queue tokens separate from OPD visit queues and general stores separate from pharmacy stock.
6. Run workflow browser checks with populated synthetic data for each staff role and both portals. The completed admin smoke check establishes page loading and navigation, not full data-entry or legacy parity.

## Verification commands

From `backend`: `npx tsc -p tsconfig.json --noEmit`, `npm run test:integration`, and (with the local API/frontend running) `npx tsx src/modules/feature-port/feature-port.browser-check.ts`.

From `frontend`: `npm run build` builds admin and doctor portals.

The legacy tree contains XHTML view definitions rather than the original Java services. Rules absent from those views require workflow evidence before they can be claimed as matched. Full legacy parity is not yet complete. No production deployment or commit has been performed.
