# NimbusLab

## Project overview

**Project:** NimbusLab · **Name:** Avinash Jha · **Roll number:** 2500320100350 · **Problem:** 1

Simulated IaaS console for placing lab VMs, managing their lifecycle, and billing tenants.

## System parameters

All values live in [`config.js`](./config.js): four hosts; 16 physical cores and 32 GB RAM each; 1.5× CPU overcommit, giving 24 vCPU per host; no RAM overcommit; Best-Fit by default with an admin switch to First-Fit; ₹3 per vCPU-hour and ₹0.50 per GB-hour. The image catalogue has Ubuntu, Debian, Fedora, and Windows Server.

## Technical architecture

See [`architecture.svg`](./architecture.svg) and [`architecture.png`](./architecture.png). The browser UI and Node API run together as a stateless web service on Render Free (PaaS). Neon Free Postgres (PaaS) stores tenants, users, hosts, VMs, placement policy, and event history. NimbusLab itself simulates IaaS for its users. No object storage is needed. A production alternative is to host the static `public/` directory on Vercel or Netlify and proxy `/api` and `/health` to Render.

Host placement, restart, and migration use a Postgres transaction with an advisory lock. This serializes resource decisions across API instances. Billing reconstructs each Running interval from `started`, `stopped`, and `terminated` events; migration does not change the meter. Stopped VMs keep their assigned host but reserve no resources. If a restart cannot fit there, the scheduler selects another host.

### Service and deployment model per layer

| Layer | Where it runs | Service model | Why |
|---|---|---|---|
| Frontend (UI) | Static files and the browser app, served by the Render web service | SaaS, used through a browser | Tenants and admins only need a browser. Served from the same origin as the API, so there is no CORS setup. |
| Backend (API) | Render Free web service, Node.js and Express | PaaS | Render builds from the repo and runs `npm start`. The service is stateless, so it can restart or scale out without losing data. |
| Database | Neon Free, PostgreSQL 17 in Singapore | PaaS (managed database) | Neon handles backups, the connection string and the server. All durable state lives here: tenants, users, hosts, VMs, events and scaling groups. |
| Simulated infrastructure | Inside the API, four hosts in `config.js` | IaaS (this is what the product simulates) | Hosts, placement, migration and metering are simulated as data, as the problem asks. No real VMs are created. |
| Code | Public GitHub repository | SaaS (Git hosting) | Source control, and the trigger for Render's deploys from `main`. |

Deployment is one push to `main`, which Render builds and runs. Set `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ROLL_NO` and `GIT_COMMIT` in Render, as listed in `.env.example`.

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
| PATCH | `/api/vms/:id` | `action: "load"` with `cpuPercent` (0 to 100) sets a running VM's simulated CPU load |
| POST | `/api/consolidate` | Bonus: pack VMs onto fewer hosts and power off empty hosts. Body `{ "dryRun": true }` previews, **admin** |
| GET | `/api/heatmap?hours=24` | Bonus: host utilisation per hour, rebuilt from the event log (1 to 168 hours) |
| GET | `/api/groups` | Bonus: auto-scaling groups (own, or all for admin) |
| POST | `/api/groups` | Bonus: create a group with `name`, `vcpu`, `ramGb`, `image`, `threshold` (CPU %), `maxSize` (max 20), plus `tenantId` for admin. Starts one VM from the template |
| POST | `/api/groups/:id/evaluate` | Bonus: if the group's average CPU is above its threshold and it is under `maxSize`, add one VM from the template. Returns the decision |

## Bonus features

- **Consolidation.** The Hosts card has a Consolidate button (admin). Hosts are emptied from least-loaded upward, and a host is emptied only if all of its VMs fit on hosts that already run work. Emptied hosts are marked powered off, and the response reports the estimated watts saved using `hostPowerWatts` in `config.js`. Placement or migration onto a powered-off host powers it back on.
- **Utilisation heatmap.** Shows each host's vCPU use per hour for the last 24 hours. It is rebuilt from the event log, so it survives restarts.
- **Auto-scaling group.** Create a group with a CPU threshold and a maximum size. The average CPU of its running VMs comes from each VM's simulated load (set with `action: "load"`). Pressing Evaluate, or posting to `/api/groups/:id/evaluate` from any timer, adds one VM when the average is above the threshold. Scale-in is not implemented.
- **AI bonus** is not implemented.

## Demo data and live activity

`npm run seed:demo` adds three demo tenants (`demo-python@nimbuslab.dev`, `demo-cloud@nimbuslab.dev`, `demo-group7@nimbuslab.dev`) with running and stopped VMs, 24 hours of lifecycle and migration events, per-VM CPU load, and an auto-scaling group. The demo logins use the password in `DEMO_PASSWORD`. Set `DEMO_PASSWORD` in your shell; the script refuses to run without it, and it does nothing if the demo tenants already exist.

`npm run simulate` drives the public API with random, valid actions against the demo tenants, so the event trail, billing and heatmap keep changing while the console is open. It needs `SIM_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `DEMO_PASSWORD`, and `SIM_INTERVAL_MS` is optional (default 15000). Stop it with Ctrl+C.

Run `npm test` for the placement and billing tests.

## Important links

- Live demo: https://nimbuslab-4oz4.onrender.com
- Health: https://nimbuslab-4oz4.onrender.com/health
- GitHub repository: https://github.com/404Avinash/NimbusLab_350
- Demo video: not yet recorded. The recording script is in [`docs/demo`](./docs/demo).

## Declaration

This project is the student's own individual work, released as open source.
