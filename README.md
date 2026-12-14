# Concert Ticket Booking System
Application for booking concert tickets.

## Tech Stack
React + Typescript frontend, Nodejs + Typescript (Express) backend, PostgreSQL

| Tier      | Price  |
|-----------|--------|
| VIP       | $100   |
| Front Row | $50    |
| GA        | $10    |

Seed inventory (Demo Data): VIP 20, Front row 50, GA 200.

## How to run it 

### A: Docker

Prequisites: Docker.

```bash
docker compose up -d --build
```

- web-app: http://localhost:8000 (nginx serves the React build and proxies `/api` to the backend)
- backend-api: http://localhost:3001

To stop:
```bash
    docker compose down
```

### B: Local Dev (Hot reload)

Prerequisites: Node 20+, Docker

``` bash
# For DB
docker compose up -d db 
cd backend && npm install && npm run dev
cd fronend && npm install && npm run dev
```

## API

| Method | Path                 | Notes                                                                              |
|------|------------------------|------------------------------------------------------------------------------------|
| GET  | `/api/tiers`           | Tiers with price (cents, USD), `total`, `available`                                |
| POST | `/api/bookings`        | Header `Idempotency-Key` required. Body: `{ userId, items: [{tierId, quantity }]}` |
| GET  | `/api/bookingg/:id`    | Fetch a booking                                                                    |
| GET  | `/api/health`          | Liveness + DB check                                                                |


`POST /api/bookings` response: `201` confirmed, `200` replay of a confirme booking (same key), `402` payment failed, `409` sold out  (`SOLD_OUT`), `400` validation error.


### Double Booking scenerio ( How was it prevented ?)

file: `backend/src/bookingService.ts`

1. **Atomic conditional decrement.**  Stock is reserved with a single statement:
    `UPDATE tiers SET available = available - $available - $qty WHERE id = $id AND available >= $qty`.
    Postgres row-locks the tier, re-checks the condition against the latest committed value, then writes. There is no "read stock, then write stock" gap, so two concurrent
    buyers cannot both take the last ticket. IF 0 rows are update, the tier is sold out.

2. **All-or-nothing orders.** A multi-tier order reserves inside one transaction. If any tier is short, the transaction is rolled back and nothing leaks.

3. **Deadlock avoidance** tier rows are always locked in sorted order `tier_id`.

4. **DB constraints as a safety net.** `CHECK(available >=0) || CHECK(available <= total)` make overselling impossible even if the application code have a bug.

5. **Idempotency** `bookings.idempotency_key`  is `UNIQUE`. hence the booking is inserted with `ON CONFLICT DO NOTHIGN`. Client retries return the original booking instead of reserving or charging double. Then the frontend generates 1 key per purchase attempt and reuses it on network issues.

6. **Reserve -> Pay -> Confirm** Inventory is reserved (short tx), then the payment is simulated outside any transaction, then the booking becomes `CONFIRMED` or in case of failure, `FAILED` with inventory release. Holding row locks during a slow payment call would serialise all buyers of a tier. A state transition (`WHERE status = 'PENDING'`) ensure that the inventory is relased at most once.

7. **Reaper** A background task expires `PENDING` holds older than the allocated time limit i.e. 2 minutes and returns the inventory.


### Tests

file: `test/booking.test.ts`

1. 50 parallel buyers for 10 tickets -> exactly 10 succeed
2. Opposite-order multi-tier orders don't deadlock.
3. Failed payments restore the stock.
4. Same Idempotency Key * 5 = One booking.
5. reaper releases exactly once.


### Trade-offs

- **Counters instead of individual seats.** Tiers are general inventory (no seat map), so a counter row per tier is simplest and fastest. If seat selection were required, i would model one row per seat and use `SELECT ... FOR UPDATE SKIP LOCKED` or a unique `(event, seat)` constraint.

- **Hot-row contention.** All buyers of one tier update the same row, which serialises them. At a few ms of lock time this is fine for this scale. For extreme hot events, shard the counter into N sub-buckets, or put a queue.

- **Postgres over in-memory** Correctness matters more than raw speed for money-related inventory. Redis can be added later for caching, not as the source of truth.

- **Reserve-then-pay (hold)  vs Pay-then-reserve** Pay-then-reserve could charge people for tickets that are gone. Holds need expiry handling.

- **Prices come from the DB** Never from the client. Money stored as integer cents. Single display currency (USD) formatted with `Intl.NumberFormat`.

- **Polling** (5 s) rather than websockets: simpler, and the server revalidates on booking anyway. SSE should be the next.

- **Mock Users ** Random `userId` in localstorage. No auth. `userId` is trusted from the body which would obviously come from the auth token in real scenerios.

- **`paymentOutcome` request field** exists only to demo/test the failure path, it would be removed (or gated behing a non-production flag) in a real scenerio.

- **Not done** idempotency-key payload comparison (same key with a different body should return 422), per-user purchasa limits, rate limiting, observability code, refunds when a hold expires mid-payment (the code flags it with `HOLD_EXPIRED`).


## Scaling & Availability (Design discussions)

### Scale: ~1M DAU, ~50K concurrent users

- **Stateless API** behind a load balancer, autoscaled horizontally ( the app keeps no state in memory)

- **Read path is the bulk of traffic** (browsing availability). Serve the catalog through a CDN with 1-2s TTL and Redis in front of Postgres. Slightly stale counts are fine, the booking pah is always authorative.

- **Write path** is much smaller compared to read. At 50k concurrent users, assume at most a few thousand booking requests per second at peak. A single postgres primary handles thousands of short transactions per second. Use connnection pooling.

- **Flash-sale spikes** A queue that admits users at a rate that DB can sustain, plus sharded counters for hot tiers.

- Payments move to async workflow in prod (webhook confirmation) - the `PENDING` state already suits this model.

### Global users
- Static frontend on a CDN. Reachable API. Maybe region-specific cluster.

- **Inventory must have one write**  to prevent double-booking, so writes go to a single primary region and the rest of world forwards to it. Cross-region latency (~100-250ms) still fits the p95 budget. Read replicas in each region serve availability.

- Multi-writer/ active-active is possible with a globally consistent database (Aurora Global with write forwarding) at the cost of higher write latency. Partitioning events by home region will be the cheaper option.


### Availability:99.99% (~52 minutes downtime per year)
- No single points of failure: multiple stateless instances across 3 AZ's, health checked (`/api/health`), rolling/blue-green deploys.

- Postgres with synchronous standby in another AZ and automatic failover (RDS MUlti-AZ), PITR backups and a cross-region replica for DR scnerios.

- **Safe retries** idempotency keys mean clients and load balancers can retry across a failover without double-booking.

- Timeouts, circuit breakers and bulkheads around the payment provider so its failures dont take down browsing; graceful degradation (serve cached catalog if the DB is briefly unavailable, disable booking only)

- Monitoring/alerts on error rate, latency and oversell invariants (`available < 0` cant happen, but reconcile `total = available + sum (active reservations)`) periodically.

### Performance: booking p95 < 500ms
- Booking DB work is ~3-5 indexed statements in a transaction of a few ms, payment is outside the transaction.

- Keep the API in the same region as the primary DB, pool connections, avoid N+1 (already one UPDATE per tier).

- Real payment latency is the main variable, use async confirmation (return `202 PENDING`), notify client via SSE/polling so the synchronous pth stays well below 500ms

- load-test and set SLO alerts on P95.

