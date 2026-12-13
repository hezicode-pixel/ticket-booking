import {config} from "./config.js";

export type PaymentOutcome = "success" | "fail";

export async function charge(
    _amountCents: number,
    forced? : PaymentOutcome
) : Promise<{ ok : boolean, reason?: string}>
{
    if (config.paymentLatencyMs > 0) {
        await new Promise((r) => setTimeout(r, config.paymentLatencyMs));
    }

    const fail = forced ? forced === "fail" : Math.random() < config.paymentFailureRate;
    return fail ? { ok: false, reason: "Payment declined (simulated)" } : { ok: true };
}