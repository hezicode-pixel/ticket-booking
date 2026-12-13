import { pool } from "./db.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tiers (
    id    TEXT PRIMARY KEY,
    name  TEXT NOT NULL,
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
    total INTEGER NOT NULL CHECK (total >= 0),
    available INTEGER NOT NULL CHECK (available >= 0),
    sort_order INTEGER NOT NULL,
    CHECK (available <= total)
);

CREATE TABLE IF NOT EXISTS bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT UNIQUE NOT NULL,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'FAILED', 'EXPIRED')),
    total_cents INTEGER NOT NULL,
    failure_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(created_at) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS booking_items (
    booking_id UUID NOT NULL REFERENCES bookings(id),
    tier_id TEXT NOT NULL REFERENCES tiers(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_cents INTEGER NOT NULL, 
    PRIMARY KEY (booking_id, tier_id)
);
`;

export const SEED_TIERS = [
    {
        id: "VIP",
        name: "VIP",
        priceCents: 10000,
        total: 20,
        order: 1
    },
    {
        id: "FRONT_ROW",
        name: "Front Row",
        priceCents: 5000,
        total: 50,
        order: 2    
    },
    {
        id: "GA",
        name: "General Admission",
        priceCents: 1000,
        total: 200,
        order: 3
    }
]

export async function migrate(): Promise<void> {
    await pool.query(SCHEMA);
    for (const tier of SEED_TIERS) {
        await pool.query(
            `INSERT INTO tiers (id, name, price_cents, total, available, sort_order)
             VALUES ($1, $2, $3, $4, $4, $5)
             ON CONFLICT (id) DO NOTHING`,
            [tier.id, tier.name, tier.priceCents, tier.total, tier.order]
        );
    }
}