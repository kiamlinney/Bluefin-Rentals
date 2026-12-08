---
paths:
  - "src/routes/policies/**"
  - "src/routes/policies.tsx"
  - "src/components/policies/**"
  - "src/lib/policy-sections.ts"
  - "src/lib/policies.ts"
  - "ImportantFiles/policy-review.md"
  - "tests/policy-review.test.ts"
  - "scripts/verify-policy-docs.ts"
---

### Terms of service and privacy policy (drafts)

Both are written in full but are **drafts** (2026-10-12). Anything the owners haven't decided
is an `<OwnerDecision id="OD-…">` placeholder on the page, and wording for a lawyer is
`<LegalReview id="LR-…">` (`src/components/policies/PolicyParts.tsx`). Every id is listed in
`ImportantFiles/policy-review.md`, and `tests/policy-review.test.ts` fails if a page and that
document disagree. **Never resolve a marker with a guess.** Replace it only with the owners'
answer, then move its row to Resolved and add a decisions-log row.

- **Terms section numbers come from `src/lib/policy-sections.ts#TERMS_SECTIONS`.** Cite a
  section with `termsSection('deposit')` in code and `<!-- const:TERMS_SECTION_DEPOSIT -->section
  6<!-- /const -->` in `ImportantFiles/`, never a typed number. The terms were reordered on
  2026-10-12 (eligibility and booking first), which is why this exists.
- **The privacy policy describes what the code collects.** Its header comment lists the code
  each claim rests on. A new third-party service, analytics, marketing email, a new table of
  personal data, or a change to what's kept means the privacy page changes in the same piece of
  work. Facts it depends on: no analytics or ad pixels, photos stripped of EXIF, **videos
  uploaded with their metadata**, ID images never copied, Supabase in `us-east-2`.
- The ID step says what's kept. The checkout agreement line no longer links the privacy
  policy (Liam chose the short line on 2026-12-04; the footer links it on every page).
