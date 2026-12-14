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

