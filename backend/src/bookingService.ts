import { pool, withTX } from "./db.js";
import pg from "pg";
import { config } from "./config.js";
import { charge, PaymentOutcome } from "./payment.js";
import { AppError } from "./errors.js";

export interface BookingItemInput {
    tierId: string;
    quantity: number;
}
export interface CreateBookingInput {
    idempotencyKey: string;
    userId: string;
    items: BookingItemInput[];
    paymentOutcome?: PaymentOutcome;
}

export interface BookingView {
    id: string;
    totalCents: number;
    status: BookingStatus;
    failureReason: string | null;
    items: {
        tierId: string;
        quantity: number;
        unitPriceCents: number;
    }[]
}

export type BookingStatus = "PENDING" | "CONFIRMED" | "FAILED" | "EXPIRED";


export async function listTiers() {
    const { rows } = await pool.query(`
        SELECT id, name, price_cents, total, available FROM tiers ORDER BY sort_order ASC
    `);
    return rows.map(row => ({
        id: row.id as string,
        name: row.name as string,
        priceCents: row.price_cents as number,
        total: row.total as number,
        available: row.available as number
    }));
}

export async function createBooking(
    input: CreateBookingInput
): Promise<{ booking: BookingView; replayed: boolean }> {
    const reserved = await reserve(input);
    if (reserved.replayed) {
        return { booking: reserved.booking, replayed: true };
    }
    const booking = reserved.booking;

    let payment: { ok : boolean, reason?: string};

    try {
        payment = await charge(booking.totalCents, input.paymentOutcome);
    }
    catch {
        payment  = { ok: false, reason: "Payment provider is experiencing issues" };
    }

    if(!payment.ok) {
        await withTX((c) => releaseHold(c, booking.id, "FAILED", payment.reason ?? "Payment failed"));
        return { booking: (await getBooking(booking.id))!, replayed: false };
    };

    const confirmed = await pool.query(
        `UPDATE bookings SET status = 'CONFIRMED', updated_at = now() WHERE id = $1 AND status = 'PENDING'`,
        [booking.id]
    );

    if (confirmed.rowCount === 0) {
        throw new AppError(
            409,
            "HOLD_EXPIRED",
            "Reservation expired before payment completed; payment would be refunded",
        );
    }
    return { booking: (await getBooking(booking.id))!, replayed: false };
};


export function reserve(
    input: CreateBookingInput,
): Promise<{ booking: BookingView; replayed: boolean }> {
    const merged = new Map<string, number>();
    for (const item of input.items) {
        merged.set(item.tierId, (merged.get(item.tierId) ?? 0) + item.quantity);
    }
    const items = [...merged.entries()].map(([tierId, quantity]) => ({ tierId, quantity })).sort((a, b) => a.tierId.localeCompare(b.tierId));

    for (const item of items) {
        if(item.quantity > config.maxQuantityPerTier) {
            throw new AppError(
                400,
                "QUANTITY_EXCEEDS_MAX_PER_TIER",
                `Quantity for tier ${item.tierId} exceeds maximum allowed per tier`,
            );
        }
    }

    return withTX(async (c) => {
        const { rows : tierRows } = await c.query(
            `SELECT id, price_cents FROM tiers WHERE id = ANY($1::text[])`,
            [items.map((i) => i.tierId)],
        );

        const prices = new Map<string, number>(tierRows.map((r) => [r.id as string, r.price_cents as number]));
        for (const item of items) {
            if(!prices.has(item.tierId)) {
                throw new AppError(
                    400,
                    "INVALID_TIER_ID",
                    `Tier ID ${item.tierId} does not exist`,
                );
            }
        }

        const totalCents = items.reduce((sum, item) => sum + (prices.get(item.tierId)! * item.quantity), 0);

        const inserted = await c.query(
            `INSERT INTO bookings (idempotency_key, user_id, total_cents, status) VALUES ($1, $2, $3, 'PENDING') ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
            [input.idempotencyKey, input.userId, totalCents]
        );

        if(inserted.rowCount === 0) {
            const existing = await c.query(`SELECT id FROM bookings WHERE idempotency_key = $1`, [input.idempotencyKey]);
            return { booking: (await getBooking(existing.rows[0].id, c))!, replayed: true };
        }

        const bookingId = inserted.rows[0].id as string;

        for(const item of items) {
            const res = await c.query(
                `UPDATE tiers SET available = available - $2 WHERE id = $1 AND available >= $2 RETURNING available`,
                [item.tierId, item.quantity]
            );
            if(res.rowCount === 0) {
                throw new AppError(
                    400,
                    "SOLD_OUT",
                    `Not enough stock available for tier ${item.tierId}`
                );
            }
        await c.query(
            `INSERT INTO booking_items (booking_id, tier_id, quantity, unit_price_cents) VALUES ($1, $2, $3, $4)`,
            [bookingId, item.tierId, item.quantity, prices.get(item.tierId)]
        );
        }

        return { booking: (await getBooking(bookingId, c))!, replayed: false };
    });
}

export async function releaseHold(
    client: pg.PoolClient,
    bookingId: string,
    newStatus: "FAILED" | "EXPIRED",
    reason: string
): Promise<boolean> {
    const moved = await client.query(
        `UPDATE bookings SET status = $2, failure_reason = $3, updated_at = now() WHERE id = $1 AND status = 'PENDING' RETURNING id`,
        [bookingId, newStatus, reason]
    );

    if(moved.rowCount === 0) return false;

    const {rows} = await client.query(`SELECT tier_id, quantity FROM booking_items WHERE booking_id = $1 ORDER BY tier_id`, [bookingId]);

    for (const row of rows) {
        await client.query(
            `UPDATE tiers SET available = available + $2 WHERE id = $1`,
            [row.tier_id, row.quantity]
        );
    }

    return true;
}

export async function getBooking(
    id: string,
    client: pg.Pool | pg.PoolClient = pool,
): Promise<BookingView | null> {
    const b = await client.query(`SELECT id, total_cents, status, failure_reason FROM bookings WHERE id = $1`, [id]);
    if(b.rowCount === 0) {
        return null;
    }
    const items = await client.query(`SELECT tier_id, quantity, unit_price_cents FROM booking_items WHERE booking_id = $1 ORDER BY tier_id`, [id]);

    const row = b.rows[0];

    return {   
        id: row.id,
        totalCents: row.total_cents,
        status: row.status,
        failureReason: row.failure_reason,
        items: items.rows.map((r) => ({
            tierId: r.tier_id,
            quantity: r.quantity,
            unitPriceCents: r.unit_price_cents
        }))
    };
}


export async function expireStaleBooking(): Promise<number> {
    const {rows} = await pool.query(
        `SELECT id FROM bookings
         WHERE status = 'PENDING' AND created_at < now() - ($1 || ' seconds')::interval 
         ORDER BY created_at LIMIT 100
        `,
        [String(config.holdTtlSeconds)]
    );
    let released = 0;
    for (const r of rows) {
        const ok = await withTX((c) => releaseHold(c, r.id, "EXPIRED", "Reservation expired"));
        if (ok) released++;
    }

    return released;
}