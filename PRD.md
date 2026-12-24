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
- **Print-Ready Pass (`$9` One-Time, Google Sign-In):**
  - **Large-Format Poster PDFs (`18×24"` & `24×36"`)** calibrated for Staples / FedEx / Walgreens matte foam board printing.
  - **6 Designer Stationery Themes:** `Minimal`, `Classic Ivory`, `Botanical Sage`, `Black-Tie Gold`, `Terracotta Arch`, `Romantic Editorial`.
  - **5×7" Printable Table Number Signs PDF** (2 per sheet, matching chosen theme).
  - **2D Venue Setup Floor Plan PDF & PNG** (with room dimensions, rental table specs, landmarks, headcounts, and High Chair / Wheelchair markers).
  - **Live Full-Data Preview:** Users preview their own real guest list in all Pro formats & themes before purchasing (with a transparent `PRO PREVIEW` banner on locked items).
- **Google Sign-In and Cloudflare D1**
  - Free planning requires no account. Google OAuth identifies the buyer by Google sub. Cloudflare Pages Functions manage HttpOnly cookies for OAuth and sessions. D1 stores account details, checkout attempts, order entitlements, refund and dispute records, and webhook event IDs.
  - The pass grants permanent access on seating.215lab.com across devices signed into the same Google account. Guest lists, floor plans and PDF/PNG rendering remain browser-local.
- **Creem Checkout and Webhooks**
  - POST /api/checkout creates or reuses a checkout for the signed-in buyer. The static noindex /checkout-return page sends the checkout ID to /api/checkout/confirm for server-side verification. Signed Creem webhooks reconcile purchases independently.
  - A full refund under the 14-day policy, cumulative refunds reaching the paid amount, or a dispute revokes that order even if completion arrives later. A new paid order can grant access independently.
  - Refresh /api/auth/me on mount, tab visibility and Export Studio open. Verify again before each Pro PDF or PNG. Allow free exports and previews when checkout is unavailable.
  - Session storage preserves the originating allowlisted path, export selection and optional shared fragment for 30 minutes. Only the pathname goes to OAuth. Checkout requests contain no plan data.
