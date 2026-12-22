# AGENTS.md — Fawn Fashion E-commerce

## Project Overview

- **Brand:** **Fawn** — dual-era fashion storefront (`1968 · Báo In` ↔ `2026 · Flagship`) + single-era (`2026`) Admin Dashboard.
- **Scope:** Gói 2 Professional V1.0 (`$0/no-card` baseline: Vercel Hobby + Render Free 1 web service + Supabase Free PostgreSQL + Cloudinary Free + Brevo Free + UptimeRobot + Postgres-backed queue behind `enqueue()`).
- **Primary Docs:**
  - `docs/spec.md` & `docs/srs/01..07` — Functional & business requirements.
  - `docs/database_spec.md` — PostgreSQL 16 (Prisma) schema, locks, indexes, ERD.
  - `docs/api_spec.md` — REST `/api/v1/` contract & Permission Keys.
  - `docs/tech_spec.md` & `docs/security_spec.md` — Architecture & security rules.
  - `DESIGN.md` & `CONTEXT.md` — UI/UX tokens, motion specs, `public/images/` assets, and Stitch node mapping (`projects/5966808568791229961`).

## Agent skills

### Issue tracker

Issues and specs for this repo live as **GitHub Issues** in `MaGiaVy/Fawn-Fashion` (`gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical defaults: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `docs/GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
