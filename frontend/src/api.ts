import { ApiError } from "./error";

export interface Tier {
    id: string;
    name: string;
    priceCents: number;
    total: number;
    available: number;
}

export interface Booking {
    id: string;
    status: "PENDING" | "CONFIRMED" | "FAILED" | "EXPIRED";
    totalCents: number;
    failureReason: string | null;
    items: {tierId: string; quantity: number; unitPriceCents: number}[];
}

export async function fetchTiers(): Promise<Tier[]> {
    const res = await fetch("/api/tiers");
    if (!res.ok) throw new ApiError(res.status, "FETCH_FAILED", "Could not load ticktes");
    return (await res.json()).tiers; 
}

export async function createBooking(args: {
    idempotencyKey: string;
    userId: string;
    items: {tierId: string; quantity: number
    }[];
    paymentOutcome?: "success" | "fail";
}): Promise<Booking> {
    const {idempotencyKey, ...body} = args;
    const res = await fetch("/api/bookings", {
        method: "POST",
        headers: {"Content-type": "application/json", "Idempotency-Key": idempotencyKey},
        body: JSON.stringify(body)
    });

    const json = await res.json();
    if (res.ok) return json.booking;
    if (json.booking) return json.booking;
    throw new ApiError(res.status, json.error?.code ?? "ERROR", json.error?.message  ?? "Booking failed");
}