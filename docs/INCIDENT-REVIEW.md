# RouteSphere incident review

- **Stale GPS marker** — compare event time and receipt time. An older event stays in history but cannot replace the current position.
- **Duplicate feed event** — confirm shipment and event UUIDs. A matching duplicate is accepted without inserting a second record. A changed payload is rejected.
- **Delayed tracking** — inspect shipment state and deadline, then check the outbox. A delayed notice is generated once per shipment.
- **Route failure** — compare cumulative load with capacity and review whether each service interval fits before its deadline. A rejected plan writes no result.
- **Notification backlog or outage** — inspect the next delivery time and attempts. The mock worker retries with backoff and stops after five failures. The administrator can reset exhausted jobs.
- **Concurrent assignment** — inspect the shipment and fleet state. Partial unique indexes reject a second active assignment even under concurrent requests.
