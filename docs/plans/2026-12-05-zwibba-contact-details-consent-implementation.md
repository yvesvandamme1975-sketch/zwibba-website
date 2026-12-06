# Zwibba Contact Details and Consent Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Collect private, market-specific contact details with two separate optional consents, without exposing them publicly.

**Architecture:** Nullable columns on `User`, an append-only `ContactConsent` table, one authenticated write endpoint with a strict allowlist, a consent-filtered export script, a shared PWA form used as a required step and as a profile section, and a new legal catalog version.

**Tech Stack:** NestJS 11, Prisma 6, PostgreSQL, vanilla ES modules, node:test, supertest.

## Task 1 — Index the plan pair

**Files:** modify `docs/plans/README.md`.

1. Append both documents to the index.
2. Run `git diff --stat docs/plans/README.md`; expect one file changed.
3. `git commit -m "docs: plan contact details and consent"`

## Task 2 — Schema, validation, consent and API

**Files:** modify `apps/api/prisma/schema.prisma`, `apps/api/src/auth/auth.module.ts`, `apps/api/src/profile/profile.service.ts`, `apps/api/src/profile/profile.controller.ts`; create `apps/api/prisma/migrations/20261205100000_contact_details_consent/migration.sql`, `apps/api/src/common/contact-details.ts`, `apps/api/src/profile/contact-consent.ts`, `apps/api/src/profile/contact-export.ts`, `apps/api/scripts/export-consented-contacts.ts`, `apps/api/test/profile/contact-details.test.ts`, `apps/api/test/profile/contact.e2e-spec.ts`, `apps/api/test/profile/contact-export.test.ts`.

1. Write the failing tests: per-market required fields, hostile input, unknown keys, consent off by default, stale notice hash, append-only withdrawal, atomic commit, cross-account isolation, public seller allowlist, export filtering and CSV escaping.
2. Generate the migration with `prisma migrate diff --from-schema-datamodel <previous> --to-schema-datamodel prisma/schema.prisma --script`, then implement.
3. Run `pnpm -C apps/api test` and `pnpm -C apps/api build`; expect `# fail 0` and a clean build.
4. `git commit -m "feat: private contact details and append-only consent evidence in the API"`

## Task 3 — PWA form, required step and profile section

**Files:** modify `App/app.js`, `App/app.css`, `App/services/profile-service.mjs`, `App/features/profile/profile-screen.mjs`; create `App/utils/contact-details.mjs`, `App/features/profile/contact-details-form.mjs`, `tests/contact-details.test.mjs`.

1. Write the failing tests: market fields, gate only on an explicit `contactComplete: false`, unticked separate consents, escaping, typed values kept after an error, service payload and field errors.
2. Implement; keep typed values, ticks and caret across background renders.
3. Run `npm test` and `npm run build`; expect `# fail 0`. Drive the flow in a browser against a mocked API at 320 and 390 px for both markets.
4. `git commit -m "feat: contact details form with per-market fields and optional consents"`

## Task 4 — Legal catalog version (deferred by the owner on 2026-12-06)

The catalog commit was reverted before merge: the notices await legal review. Until a catalog version of at least `CONSENT_MIN_POLICY_VERSION` is published, the API offers no consent document, refuses grants and the app shows no consent box. Contact details are collected with a short information line in the form. The steps below remain the work to do at that release.

**Files:** create `apps/api/assets/legal/2026-12-05/*.md`; modify `apps/api/assets/legal/manifest.json`, `tests/legal-pages.test.mjs`.

1. Update the catalog test for the new version and assert the notices state the data, both purposes, payment, default-off boxes and withdrawal.
2. Write the three privacy notices; bump version and date in terms and legal notices; regenerate every `sha256`.
3. Run `npm test`, `npm run build`, `npm run smoke:production-contracts`; expect `# fail 0`.
4. `git commit -m "docs: legal catalog 2026-12-05 with contact details and consent purposes"`

## Task 5 — Release checks (owner decision, not automated)

1. Legal review of the three notices; set `effectiveAt` to the release date and regenerate hashes.
2. Deploy API first (additive migration), then the PWA; verify each Railway service SHA.
3. With a real account per market: required step, save, consent grant and withdrawal, public seller page free of private data, export of a consented test contact.
