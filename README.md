# RouteSphere

RouteSphere is a logistics workspace for assigning shipments, coordinating warehouse loading, recording delivery proof, and estimating routes. The dispatch board pairs a simulated map with a shipment queue. Drivers, warehouse staff, and customers get a view scoped to their work.

**[Submission PDF](output/pdf/RouteSphere-Submission.pdf)** · **[Architecture and ER diagram](docs/ARCHITECTURE.md)** · **[OpenAPI](docs/openapi.json)** · **[Assessment evidence](#assessment-evidence)**

![RouteSphere dispatch board with map and shipment queue](docs/dispatch-board.png)

## What RouteSphere does

| Workspace | Workflow |
| --- | --- |
| Dispatch | Create shipments, assign available drivers and vehicles, and inspect the map and queue |
| Driver and warehouse | Load assignments, start transit, submit simulated GPS, and record delivery proof |
| Customer | Track delivery milestones, see an ETA, and download proof for an owned shipment |
| Fleet administration | Manage vehicle availability and retry failed notices |

**GPS correctness.** Late events remain in history while the latest-position projection advances only when an incoming event sorts newer. Duplicate event IDs replay safely, and GPS updates never change delivery status. The architecture guide explains assignment locking, route feasibility, and tracking privacy.

## Try the local demo

Open [RouteSphere](http://127.0.0.1:44380/). The setup script generates a local demo password in `.env`. Demo credentials are shared only across the synthetic accounts for this local instance.

| Role | Email | What to review |
| --- | --- | --- |
| Dispatcher | dispatcher@routesphere.test | Map, shipment queue, dispatch, and route planning |
| Driver | driver@routesphere.test | Assigned deliveries, simulated GPS, and delivery proof |
| Warehouse operator | warehouse@routesphere.test | Loading, labels, and vehicle readiness |
| Customer | customer@routesphere.test | Own shipments, delivery milestones, and proof |
| Fleet administrator | admin@routesphere.test | Fleet maintenance and notification recovery |
| Separate customer | other@routesphere.test | A customer without access to seeded shipments |

1. As dispatcher, select the **RS-2041** marker or queue row to inspect the simulated shipment and latest ETA.
2. Sign in as driver. Open **RS-2041** and record a new simulated GPS event or add delivery proof.
3. Sign in as customer. Confirm the shipment shows its milestones and proof. Raw GPS coordinates and history are restricted.
4. As dispatcher, open **Route planning**, choose an available vehicle, and select queued stops. Try a larger load than the selected vehicle allows to see a validation error.
5. As administrator, open **Fleet** to schedule maintenance for an unused vehicle and **Notifications** to review delivery and delay notices.

## Run locally

Use Node.js 20.20+, PostgreSQL 16 tools, Python 3.12, and uv. From PowerShell:

```powershell
git clone https://github.com/nikhidev/RouteSphere.git
Set-Location .\RouteSphere
.\scripts\setup-local.ps1
.\scripts\start-local.ps1
```

The web app uses port 44380, Express 44381, FastAPI 44382, and PostgreSQL 55444. Stop the application with `scripts\stop-local.ps1`.

For Docker, set values in `.env` using `.env.example`, then run `docker compose up -d --build` and `docker compose run --rm api node db/seed.mjs`. The Compose worker uses Redis and BullMQ, and the Windows worker polls PostgreSQL.

## Verification

```powershell
npm.cmd run typecheck
.runtime\venv\Scripts\python.exe -m pytest -q python
npm.cmd run test:api
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD/.runtime/playwright"
npm.cmd exec playwright install chromium
node --env-file=.env node_modules/@playwright/test/cli.js test
npm.cmd run build
```

Start the local stack before integration and browser tests. [Postman collection](docs/RouteSphere.postman_collection.json) · [Incident review](docs/INCIDENT-REVIEW.md)

The local production build, PostgreSQL API workflow, two Python tests, and two Playwright tests passed. The restore check recovered four seeded shipments and the projected position for RS-2041. Evidence files are under output/evidence/.

## Assessment evidence

| # | Assessment | Evidence or remaining verification |
| --- | --- | --- |
| 01 | Logistics frontend | Map and queue dispatch board, driver tasks, warehouse view, customer tracking and fleet maintenance. |
| 02 | Logistics APIs | Assignments, status, GPS and signed webhook, ETA, route plans, proof and maintenance. |
| 03 | Data model | Shipments, assignments, route plans, GPS history and projection, proofs, maintenance, and notices. |
| 04 | Access control | Driver assignments, customer scoping, role checks and sensitive GPS restrictions. |
| 05 | Route planning | Greedy nearest-feasible-stop sequencing with capacity, time windows and service duration. |
| 06 | Tracking service | Event validation, latest-position projection, ETA and fleet counts. |
| 07 | Workflow engine | State transitions, assignment guards, late notices, retry and idempotent updates. |
| 08 | Sandbox integrations | Schematic map, mock labels, signed synthetic feed, and mock notifications. Real providers remain. |
| 09 | Container stack | UI, API, FastAPI, database, Redis and worker definitions. Container execution remains to be verified. |
| 10 | Governance | Migration and review template. Hosted branch protections, issues and release tags remain. |
| 11 | CI/CD | Build, migration, Python, API, browser, dependency audit and image build workflow. Hosted operations remain. |
| 12 | Testing | GPS replay and ordering, coordinates, assignment concurrency, capacity, proof, privacy and retry checks. |
| 13 | API documentation | OpenAPI, Postman and FastAPI schema. |
| 14 | Deployment | HTTPS overlay, private services and backup scripts. Hosted DNS, monitoring and map keys remain. |
| 15 | Incident simulation | Local RCA for GPS ordering, delay, routing, contention, and notification outage. Hosted drills remain. |

The map is a schematic. ETA uses straight-line distance and fixed speed. No live device data or external delivery service is used.
