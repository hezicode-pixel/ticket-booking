export const config = {
    port: process.env.PORT || 3001,
    databaseURL: process.env.DATABASE_URL || "postgresql://ticket_admin:admin@123@localhost:5432/ticket_booking",
    maxQuantityPerTier: 10,
    paymentLatencyMs: Number(process.env.PAYMENT_LATENCY_MS ?? 400),
    paymentFailureRate: Number(process.env.PAYMENT_FAILURE_RATE ?? 0),
    holdTtlSeconds: Number(process.env.HOLD_TTL_SECONDS ?? 120)
};