# StatusForge — Uptime Monitoring & Live Status Pages

A production-oriented, full-stack **Uptime Monitoring & Public Status Page** platform inspired by Better Stack and Statuspage, built with **React, TypeScript, Tailwind CSS, PostgreSQL 15, Deno Edge Functions, WebSockets Realtime, and `pg_cron`** on top of open-source **InsForge**.

---

## Highlights

- **Real Automated HTTP Probing (`pg_cron` + Deno)**: Every minute, `pg_cron` triggers an authenticated Deno Edge Function (`uptime-probe`) that measures real HTTP status codes, response latency, and optional **GET body keyword assertions** (`contains` / `not_contains`, capped safely at 128 KB) to catch silent outages returning HTTP 200.
- **Interactive Telemetry UI**: 48-check interactive uptime bars with per-check tooltips, SVG latency sparklines (min / avg / p95), and live KPIs.
- **Automatic Incident Lifecycle**: Automatically opens an incident when consecutive failures reach a monitor's threshold, posts immutable timeline updates, dispatches optional signed webhooks, and auto-resolves on recovery.
- **Live Public Status Pages (`/status/:slug`)**: Shareable anonymous pages with custom logo (InsForge Storage), brand accent color, grouped services, incident history, and **WebSocket Realtime** updates (no page reloads).
- **1-Click Demo Mode**: Built-in `demo-seeder` Edge Function provisions a realistic status page with 4 live public APIs and 42 historical checks so reviewers can test the full system in seconds.

---

## Architecture

```mermaid
flowchart LR
    WEB["React + Vite + TypeScript"] -->|"@insforge/sdk (JWT / anon)"| API["InsForge Backend (:7130)"]
    API --> AUTH["Auth (JWT Sessions)"]
    API --> PG["PostgreSQL 15 + PostgREST (RLS & RPCs)"]
    API --> ST["Storage (page-assets + Storage RLS)"]
    API --> RT["Realtime WebSockets (status-page:*)"]
    API --> DENO["Deno Edge Runtime (:7133)"]
    CRON["pg_cron (* * * * *)"] -->|"POST + CRON_SECRET"| DENO
    DENO -->|"SSRF-guarded HTTP fetch"| EXT["Monitored HTTPS Services"]
    DENO -->|"Auto-incidents & webhooks"| PG
```

---

## Engineering & Security Decisions

This repository intentionally enforces security and data integrity at the **database and runtime layers**, not only in UI code:

1. **Multi-Tenant Isolation (PostgreSQL RLS)**: Every user-owned table (`status_pages`, `monitors`, `heartbeats`, `incidents`, `incident_updates`, `alert_webhooks`) enforces Row Level Security with `(SELECT auth.uid())` and recursion-safe `SECURITY DEFINER` ownership helpers pinned to `SET search_path = pg_catalog, public, pg_temp`.
2. **Sanitized Public Projections (`anon` boundary)**: Anonymous visitors have **zero direct `SELECT` privileges** on base tables. Public status pages (`/status/:slug`) query `public.get_public_status_page(page_slug)` — a `SECURITY DEFINER` RPC that strips `owner_id`, excludes hidden monitors (`show_on_status_page = false`), and never exposes `alert_webhooks`.
3. **Server-Maintained Telemetry & Append-Only Logs**:
   - Column-level `REVOKE UPDATE` + `GRANT UPDATE (...)` on `public.monitors` prevents browser clients from tampering with `current_status`, `last_status_code`, `last_latency_ms`, or `consecutive_failures`.
   - `public.heartbeats` is read-only for clients; only the server-side `uptime-probe` writes checks.
   - `public.incident_updates` is append-only (`UPDATE`/`DELETE` revoked) and automatically synchronizes parent `incidents.status` and `resolved_at` via SQL trigger.
4. **SSRF Mitigation in the Deno Prober**: `functions/uptime-probe.js` rejects private RFC1918 networks (`10.x`, `172.16-31.x`, `192.168.x`), loopback (`127.0.0.1`, `::1`), cloud metadata endpoints (`169.254.169.254`), and single-label internal Docker hostnames (`postgres`, `insforge`, `localhost`).
5. **Storage RLS**: Logos live in the `page-assets` bucket with public read access for status pages and owner-only write/delete enforcement via `storage.objects` RLS.

---

## Automated Security & Integration Tests

Run the full live test suite against the running InsForge backend:

```bash
npm test
```

`tests/security-and-e2e.test.mjs` provisions isolated real users (`Alice` vs `Bob`) plus an anonymous client (`anon`) and asserts:
- Multi-tenant isolation across status pages, monitors, and alert webhooks.
- Anonymous denial on raw tables + leak-free response from `get_public_status_page()`.
- Rejection of client tampering against server-maintained telemetry columns and `heartbeats`.
- Append-only enforcement and parent status trigger sync on `incident_updates`.
- SSRF blocking of AWS metadata (`169.254.169.254`), loopback, and internal Docker hosts.
- Live HTTPS probe timing + automatic incident opening on a simulated 503 outage.
- HTTP semantics & keyword assertions: Postgres CHECK rejects `HEAD` + keyword; `GET` detects silent HTTP 200 failures without leaking raw keywords publicly.
- Storage RLS owner isolation on `page-assets`.

---

## Local Setup

### Prerequisites
- Node.js 18+
- Docker Desktop (Compose v2)

### Run Locally

```bash
# 1. Start local InsForge backend (Postgres, PostgREST, Auth, Storage, Deno, Realtime)
npx -y @insforge/cli local start

# 2. Apply versioned database migrations
npx -y @insforge/cli db migrations up --all

# 3. Create storage bucket and deploy Deno Edge Functions
npx -y @insforge/cli storage create-bucket page-assets
npx -y @insforge/cli secrets add CRON_SECRET "replace-with-strong-random-secret"
npx -y @insforge/cli functions deploy uptime-probe --file ./functions/uptime-probe.js
npx -y @insforge/cli functions deploy demo-seeder --file ./functions/demo-seeder.js

# 4. Schedule automatic 1-minute probes via pg_cron
npx -y @insforge/cli schedules create \
  --name "StatusForge Uptime Prober" \
  --cron "* * * * *" \
  --url "http://insforge:7130/functions/uptime-probe" \
  --method POST \
  --headers '{"Authorization":"Bearer ${{secrets.CRON_SECRET}}"}'

# 5. Install dependencies, run security tests, and start the web app
npm install
npm test
npm run dev
```

- Web App: `http://localhost:5173`
- InsForge Dashboard: `http://localhost:7130`

---

## Taking StatusForge to Production

1. **Backend Hosting**: Deploy InsForge on a Linux VPS (2–4 GB RAM) using `deploy/setup.sh` behind **Caddy/Nginx** with TLS, or on Railway / Zeabur / Sealos.
2. **Durable Object Storage**: Configure **Cloudflare R2** or **AWS S3** in `.env` (`S3_BUCKET`, `S3_ENDPOINT_URL`, etc.) instead of local filesystem storage.
3. **Frontend Hosting**: Deploy the Vite app to **Vercel** or **Cloudflare Pages** (`vercel.json` SPA rewrites already included) with `VITE_INSFORGE_URL` and `VITE_INSFORGE_ANON_KEY`.
4. **Operational Hardening**: Enable SMTP for email verification/password resets, schedule daily PostgreSQL backups (`insforge backups`), and keep `API_KEY` / `CRON_SECRET` strictly server-side.

---

## License

MIT
