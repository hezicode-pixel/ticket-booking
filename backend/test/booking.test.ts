import request from "supertest";
import {pool} from "../src/db.js"
import { createApp } from "../src/app.js";
import { randomUUID } from "node:crypto";
import { beforeEach, afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate.js";
import { expireStaleBooking } from "../src/bookingService.js";


const app = createApp();

async function available(tier: string): Promise<number> {
    const { rows } = await pool.query("SELECT available FROM tiers WHERE id = $1", [tier]);
    return rows[0].available;
}

function book(items: {tierId: string; quantity: number;}[] ,  extra: object = {}, key = randomUUID()) {
    return request(app)
    .post("/api/bookings")
    .set("Idempotency-Key", key)
    .send({ userId: `user-${key.slice(0, 6)}`, items, ...extra})
}

beforeAll(async() => {
    await migrate()
});

beforeEach(async () => {
    await pool.query("TRUNCATE booking_items, bookings");
    await pool.query("UPDATE tiers SET total = 10, available = 10");
});

afterAll(async() => {
    await pool.end();
})

describe("double-booking prevention", () => {
    it("never oversells when 50 buyers race for 10 tickets", async() => {
        const results = await Promise.all(
            Array.from({length: 50}, () => book([{tierId: "GA", quantity: 1}]))
        );
        const ok = results.filter((r) => r.status === 201);
        const soldOut = results.filter((r) => r.status === 409);

        expect(ok).toHaveLength(10);
        expect(soldOut).toHaveLength(40);
        expect( await available("GA")).toBe(0);
        const {rows} = await pool.query(
            "SELECT COALESCE(SUM(quantity),0)::int AS sold FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id WHERE b.status = 'CONFIRMED'",
        );
        expect(rows[0].sold).toBe(10);
    });

    it("handles racing multi-quantity orders without over allocation", async () => {
        const results = await Promise.all(
            Array.from({length: 8}, () => book([{ tierId: "VIP", quantity: 3}])),
        )
        expect(results.filter((r) => r.status === 201)).toHaveLength(3);
        expect(await available("VIP")).toBe(1);
    });

   it("does not deadlock or leak inventory when order lock tiers in opposite order", async () => {
        const orders = Array.from({length: 30}, (_, i) =>
            i % 2 === 0
            ? book([{ tierId: "VIP", quantity: 1}, { tierId: "GA", quantity: 1}])
            : book([{ tierId: "GA", quantity: 1}, { tierId: "VIP", quantity: 1}])
        );
        const results = await Promise.all(orders);
        const ok = results.filter((r) => r.status === 201).length;
        expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(true);
        expect(ok).toBe(10);
        expect(await available("VIP")).toBe(0);
        expect(await available("GA")).toBe(0);
   });


   it("rolls back the whole order when one tier is sold out", async () => {
        await pool.query("UPDATE tiers SET available=0 WHERE id='VIP'");
        const res = await book([{ tierId: "GA", quantity: 2}, { tierId: "VIP",  quantity: 1}]);
        expect(res.status).toBe(499);
        expect(res.body.error.code).toBe("SOLD_OUT");
        expect(await available("GA")).toBe(10);
   })


   describe("payments", () => {
    it("releases inventory when payment fails", async () => {
        const res = await book([{ tierId: "FRONT_ROW", quantity: 4}], {paymentOutcome: "fail"});
        expect(res.status).toBe(402);
        expect(res.body.booking.status).toBe("FAILED");
        expect(await available("FRONT_ROW")).toBe(10);
    });

    it("uses server-side prices", async () => {
        const res  = await book([
            { tierId: "VIP", quantity: 1},
            { tierId: "FRONT_ROW", quantity: 2},
            { tierId: "GA", quantity: 3},
        ]);

        expect(res.status).toBe(201);
        expect(res.body.booking.totalCents).toBe(10000 + 2* 5000 + 3 * 1000);
    });
   });

   describe("reservation expiry" , () => {
    it("reaper releases stale PENDING holds exactly once",  async () => {
        const res = await book([{ tierId: "GA" , quantity: 3}]);
        await pool.query(
            "UPDATE bookings SET status = 'PENDING', created_at = now() - interval '1 hour' WHERE id = $1",
            [res.body.booking.id]
        );
        const [a, b] = await Promise.all([expireStaleBooking() , expireStaleBooking()]);
        expect(a + b).toBe(1);
        expect(await available("GA")).toBe(10);
    })
   });

   describe("validation", () => {
    it("requires an Idempotency-Key", async () => {
        const res = await request(app).post("/api/bookings").send({ userId: "u", items: [{tierId: "GA", quantity: 1}]});
        expect(res.status).toBe(400);
    })

    it("rejects unknown tiers and bad quantities", async() => {
        expect((await book([{tierId: "BALCONY", quantity: 1}])).status).toBe(400);
        expect((await book([{tierId: "GA", quantity: 0}])).status).toBe(400);
        expect((await book([{tierId: "GA", quantity: 11}])).status).toBe(400);
    })
   })

})