# NimbusLab

## Project overview

**Project:** NimbusLab · **Name:** [your name] · **Roll number:** [your roll number] · **Problem:** 1

Simulated IaaS console for placing lab VMs, managing their lifecycle, and billing tenants.

## System parameters

All values live in [`config.js`](./config.js): four hosts; 16 physical cores and 32 GB RAM each; 1.5× CPU overcommit, giving 24 vCPU per host; no RAM overcommit; Best-Fit by default with an admin switch to First-Fit; ₹3 per vCPU-hour and ₹0.50 per GB-hour. The image catalogue has Ubuntu, Debian, Fedora, and Windows Server.

## Technical architecture

See [`architecture.svg`](./architecture.svg) and [`architecture.png`](./architecture.png). The browser UI and Node API run together as a stateless web service on Render Free (PaaS). Neon Free Postgres (PaaS) stores tenants, users, hosts, VMs, placement policy, and event history. NimbusLab itself simulates IaaS for its users. No object storage is needed. A production alternative is to host the static `public/` directory on Vercel or Netlify and proxy `/api` and `/health` to Render.

Host placement, restart, and migration use a Postgres transaction with an advisory lock. This serializes resource decisions across API instances. Billing reconstructs each Running interval from `started`, `stopped`, and `terminated` events; migration does not change the meter. Stopped VMs keep their assigned host but reserve no resources. If a restart cannot fit there, the scheduler selects another host.

## Proof of zero cost

Render Free for the web service and Neon Free for Postgres. Enter no card and start no paid plan. Check current free tier terms before signing up.

## Scaling to 800 users

The static UI can be cached by a CDN. API requests can spread across more stateless instances because all durable state is in Postgres. The database connection limit and serialized placement lock will likely become the first bottlenecks during a burst of simultaneous VM requests. Use a connection pooler, keep queries indexed, and replace the global lock with per-host locking if load tests justify it. Render Free is intended for a demo, not a guaranteed 800-user service.

## Setup and API

Requires Node 20+, a Postgres database (Neon is suitable), and npm.

1. Copy `.env.example` to `.env` and fill in its values. Do not commit `.env`.
2. Run `npm install`.
3. Load the variables, for example with `set -a; source .env; set +a`, then run `npm start`.
4. Open `http://localhost:3000`. The database schema, four hosts, and admin account are initialized at startup. Tenant users register in the UI.

Environment variables: `DATABASE_URL` is the Postgres connection URL; `SESSION_SECRET` signs login tokens; `ADMIN_EMAIL` and `ADMIN_PASSWORD` create the first admin account; `ROLL_NO` and `GIT_COMMIT` appear in `/health`; `PORT` defaults to 3000. Set `GIT_COMMIT` to the deployed commit SHA in Render. The admin password is used only on first creation; changing it later requires updating the database.

**Render deployment:** Create a Web Service from this repository, choose the free plan, use `npm install` as build command and `npm start` as start command, and set the environment variables above. Keep the `DATABASE_URL` in Render only. Check `https://your-service.onrender.com/health` and log in before submitting. Render Free may sleep when idle. Keep the app live for the required evaluation period.

All `/api` endpoints except registration and login require `Authorization: Bearer <token>`. Admin-only endpoints are marked **admin**. IDs are numeric. Errors return `{ "error": "reason" }` with an HTTP error status.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Database-backed health check with roll number, problem, commit |
| POST | `/api/register` | Create a tenant and its first user: `email`, `password`, `tenantName` |
| POST | `/api/login` | Log in: `email`, `password` |
| GET | `/api/me` | Current user |
| GET | `/api/config` | Catalogue, rates, capacity, placement policy |
| GET | `/api/hosts` | Capacity and live used/free resources for all hosts |
| GET | `/api/vms` | Own VMs, or all VMs for admin |
| POST | `/api/vms` | Create and start: `name`, `vcpu`, `ramGb`, `image`, plus `tenantId` for admin |
| PATCH | `/api/vms/:id` | `action`: `start`, `stop`, `terminate`, or admin-only `migrate` with `targetHostId` |
| GET | `/api/tenants/:id/bill` | Event-based bill, tenant-owned or admin |
| GET | `/api/events` | Recent events, tenant-owned or all for admin |
| GET | `/api/tenants` | Tenant list, **admin** |
| PATCH | `/api/settings/placement` | Set `policy` to `best-fit` or `first-fit`, **admin** |

Run `npm test` for the placement and billing tests.

## Important links

- Live demo: [add after deployment]
- Health: [add after deployment]
- GitHub repository: [add after publishing]
- Demo video: [add after recording]

## Declaration

This project must be submitted as the student's own individual work. AI assistance used: OpenAI Codex for implementation and documentation support. Review and understand every file before declaring ownership in the submission form.
