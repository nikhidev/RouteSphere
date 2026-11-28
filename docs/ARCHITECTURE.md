# RouteSphere architecture

```mermaid
flowchart LR
 Browser --> Next
 Next --> Express
 Express --> PostgreSQL
 Express -->|Authenticated planning and ETA| FastAPI
 PostgreSQL -->|Delayed and delivered notices| Worker
 Worker -->|Compose dispatch| Redis
```

Express owns assignments, access, status transitions and proof. PostgreSQL stores source events and a latest-position projection. FastAPI calculates feasibility and ETA without retaining shipments. BullMQ can dispatch notifications in Compose. The Windows launcher uses the same durable outbox with a local poller.

```mermaid
erDiagram
 MEMBER ||--o{ SESSION : authenticates
 MEMBER ||--o{ SHIPMENT : owns_or_drives
 VEHICLE ||--o{ SHIPMENT : carries
 VEHICLE ||--o{ MAINTENANCE : records
 VEHICLE ||--o{ PLAN : routes
 SHIPMENT ||--o{ GPS : records
 SHIPMENT ||--o| POSITION : projects
 SHIPMENT ||--o{ TRANSITION : tracks
 SHIPMENT ||--o| PROOF : delivers
 SHIPMENT ||--o{ NOTICE : triggers
```

## GPS ordering

Each unique shipment and event UUID is saved exactly once. The projection only updates when the incoming timestamp and canonical event ID sort after the current pair. Late events remain in history. Exact duplicate payloads replay safely. A different payload using the same ID yields 409. Timestamp ties use the UUID to produce a stable total order. GPS does not change the authoritative shipment state.

Driver access follows the current shipment assignment. Customers can only see their shipments, delivery proof, and estimated duration. They receive no raw GPS coordinates or history. Warehouse staff can load and inspect operational shipments without access to GPS coordinates. The signed GPS feed uses HMAC-SHA256 over epoch seconds, a dot, and exact JSON bytes with a five-minute timestamp window. Configure its secret only for a trusted synthetic feed.

## Assignment and delivery

The lifecycle is queued, assigned, loaded, in transit, then delivered. Unique partial indexes prevent two active shipments using the same vehicle or driver. Shipment and vehicle locks serialize transitions and maintenance. Proof recording commits recipient, attachment, transition, and notification in one transaction. Exact replays return the existing delivery.

## Route estimates and sandbox providers

The greedy nearest-feasible-stop planner checks total load, arrival windows, and eight minutes of service time. It uses great-circle distance and a fixed 35 km/h speed. It does not optimize road mileage, traffic, or multiple vehicles and can miss feasible orderings. Map drawings, shipping labels and notifications are simulated. The dashed path in the map is illustrative. Markers reflect recorded GPS.

## Deployment

Set unique secrets and secure cookies, and use an authorized VM with DNS and the Caddy HTTPS overlay. Database, Redis and processing ports remain private in Compose. Use health endpoints and request logs for monitoring. Take encrypted storage backups and verify restoration in a temporary database.
