# Seating Chart Maker (`seating.215lab.com`) — V1 Product Requirements Document

## 1. Product Positioning & Market Wedge
- **Primary Wedge:** Wedding & Event Seating Planner -> Print-Ready Stationery & Venue Setup Pack. Directly replaces the painful two-step workflow (`The Knot / Zola CSV -> Google Sheets -> Canva`) where last-minute RSVP changes force manual poster edits.
- **Secondary SEO Side Doors:** Classroom Seating Chart Maker (`/classroom-seating-chart-maker`) and Banquet & Gala Seating Chart Maker (`/banquet-seating-chart-maker`).
- **Launch Locale:** English-first targeting Tier-1 markets (US, CA, UK, AU).

## 2. Core User Workflows & Constraint Engine
1. **The Knot / Zola / Generic RSVP CSV File Import + Bulk Paste**
   - Upload `.csv` directly from The Knot, Zola, WithJoy, Google Sheets, or Excel.
   - Auto-detects `First Name` + `Last Name` (or `Name`), `Party / Household`, `Group / Side`, `RSVP Status` (auto-skips `Declined` / `No` / `Not Attending` with count summary), `Meal / Entree`, and `Dietary / Allergy / Notes`.
2. **Household / Party Keep-Together Binding**
   - Guests sharing a `household` label (couples, families, +1s) stay together during Auto-Seat and trigger a soft warning badge if manually split across different tables.
3. **Lock / Pin Seat**
   - Any seated guest (e.g., Bride & Groom, Parents, 504/IEP front-row students) can be locked so Auto-Seat and Shuffle never move them.
4. **Separated Entrée & Allergy / Accessibility Needs**
   - **Entrée (single select):** `Standard`, `Beef`, `Chicken`, `Fish`, `Vegetarian`, `Vegan`, `Kids Meal`.
   - **Allergies & Venue Needs (multi-select):** `Gluten-Free`, `Nut Allergy`, `Dairy-Free`, `Kosher/Halal`, `High Chair`, `Wheelchair`.
   - Aggregated automatically in the planner header, Catering Roster PDF, Catering CSV, and Venue Floor Plan PDF.
5. **Keep-Apart Conflict Alerts & Sparse Table Helper**
   - Symmetric Keep-Apart rules highlight tables in amber when conflicting guests share a table.
   - Tables under 50% capacity (with at least 1 guest) show a subtle sparse indicator to help condense tables after last-minute cancellations.

## 3. Interactive Room Floor Plan
- **Tables:** Round, Banquet Rectangle, Head/Sweetheart, Classroom Pod.
- **Rotation:** Horizontal / Vertical orientation toggle for Rectangular and Head tables.
- **Room Dimensions & Rental Table Specs:** Editable room width/depth in `ft` or `m` (e.g., `40 × 26 ft`) and standard rental table specs (`60" Round`, `72" Round`, `6ft Banquet`, `8ft Banquet`, `4ft Sweetheart`, `Classroom Pod`).
- **Draggable & Editable Room Landmarks:** Add, rename, drag, and remove Dance Floor, Bar, DJ/Band, Stage/Arch, Entrance, Cake/Gift Table, and Whiteboard.

## 4. Honest Freemium Monetization (`Free` + `$9` One-Time Print-Ready Pass)
- **Pricing Philosophy:** Zero monthly subscription and zero bait-and-switch. Planning and everyday venue files are 100% free with zero watermarks. Print-shop large-format posters, designer stationery sets, and scaled venue packets unlock via a **one-time `$9` Print-Ready Pass** with unlimited last-minute re-exports.
- **Free Tier (100% Free, Zero Sign-Up, Zero Watermark):**
  - Full interactive planner (up to 400 guests, 60 tables), The Knot/Zola CSV upload, Bulk Paste, Household binding, Keep-Apart, Lock seats, JSON backup, Safe isolated share links.
  - Exports: **Catering Roster CSV**, **US Letter / A4 Minimalist Entrance Poster PDF**, **US Letter / A4 Catering Roster PDF**, **Minimalist Tent Place Cards PDF (8/sheet)**.
- **Print-Ready Pass (`$9` One-Time, Zero Login via Creem License Key):**
  - **Large-Format Poster PDFs (`18×24"` & `24×36"`)** calibrated for Staples / FedEx / Walgreens matte foam board printing.
  - **6 Designer Stationery Themes:** `Minimal`, `Classic Ivory`, `Botanical Sage`, `Black-Tie Gold`, `Terracotta Arch`, `Romantic Editorial`.
  - **5×7" Printable Table Number Signs PDF** (2 per sheet, matching chosen theme).
  - **2D Venue Setup Floor Plan PDF & PNG** (with room dimensions, rental table specs, landmarks, headcounts, and High Chair / Wheelchair markers).
  - **Live Full-Data Preview:** Users preview their own real guest list in all Pro formats & themes before purchasing (with a transparent `PRO PREVIEW` banner on locked items).
- **Static-Friendly License Architecture (honest boundaries):**
  - Single targeted Cloudflare Pages Function at `functions/api/verify-license.ts` handling the full Creem license lifecycle against the official API (`POST /v1/licenses/activate`, `/v1/licenses/validate`, `/v1/licenses/deactivate`, base URL auto-selected from the `creem_test_` key prefix). Static page requests incur zero Worker invocations.
  - Env vars: `NEXT_PUBLIC_CREEM_CHECKOUT_URL` (public payment link), secret `CREEM_API_KEY`, `CREEM_PRODUCT_ID` (fail-closed product boundary — a valid license for a different product never unlocks this app), and REQUIRED `CREEM_ENV` (must be exactly `prod` or `test`; missing, empty, or any other value — e.g. `production` — returns `503 CONFIG_ERROR`). `CREEM_ENV=prod` refuses `creem_test_` keys and only accepts upstream `mode === "prod"`; `CREEM_ENV=test` requires `creem_test_` keys and accepts upstream `mode === "test" || "sandbox"`. Missing key/product/env returns `503` — no silent degrade-to-unlock.
  - Server-side strict grant validation: only HTTP 200, `status === "active"`, `product_id` match, `mode` match (`prod` for live keys, `test`/`sandbox` for test keys), a parsable non-expired `expires_at`, and (for activate) an active `instance` are accepted. Upstream errors are never echoed to the client; they map to stable codes: `UPSTREAM_AUTH_ERROR` (503), `RATE_LIMITED` (429), `LICENSE_INVALID` (400), `UPSTREAM_UNAVAILABLE` (502).
  - Pro unlock sessions: on a successful activate/validate the Function issues a signed `sessionToken` (HMAC-SHA256 over `{ v, productId, mode, instanceId, keyPreview, iat, exp }`, key derived from `CREEM_API_KEY:CREEM_PRODUCT_ID`, 30-day cap bounded by the license's own `expires_at`). The browser caches `{ keyPreview, instanceId, sessionToken, expiresAt, activatedAt }` in localStorage, but Pro only unlocks after `/api/verify-license` (`action: "verify-session"`) re-validates the signature server-side — hand-edited localStorage can no longer unlock Pro. Session vs recovery split: an expired session or a server-confirmed `SESSION_INVALID` clears only the trusted session fields (`sessionToken`/`expiresAt`) while keeping the device recovery metadata (`instanceId`/`keyPreview`) for Re-verify / Release; transient network errors (timeout, `429`, `5xx`) clear nothing and prompt a retry; only explicit **Forget on this browser** or a successful **Release device slot** deletes the whole record. Legacy records without a signed token are treated as unverified recovery metadata — they never unlock Pro but keep their `instanceId`/`keyPreview`. In-memory Pro entitlements are re-checked against `expiresAt` (auto-expiry timer + export-time gate), and every license request (session restore, Activate, Re-verify, Release) is cancelled and superseded on modal close via a shared request sequence.
  - Privacy boundary (unchanged red line): guest data never touches a server. PDF/PNG rendering, the 400-guest planner, and all exports run client-side; only the license key is verified server-side. This makes the pass a commercial unlock gate for print formats, not server-side DRM — a fully offline client cannot be content-protected, and we don't pretend otherwise.
  - Client lifecycle UX: `Activate Key` (new device, claims a Creem device slot) vs `Re-verify Existing Key` (validate with cached `instance_id`, restores a purchase without consuming an extra slot); `Forget on this browser` (local-only clear, slot stays in use) vs `Release device slot` (calls `/v1/licenses/deactivate` with the `instance_id` to truly free the slot). All license requests carry a 10-second client timeout with cancellation on modal close.
