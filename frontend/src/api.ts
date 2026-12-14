import { ApiError } from "./error";

export interface Tier {
    id: string;
    name: string;
    priceCents: number;
    total: number;
    available: number;
}

export async function fetchTiers(): Promise<Tier[]> {
    const res = await fetch("/api/tiers");
    if (!res.ok) throw new ApiError(res.status, "FETCH_FAILED", "Could not load ticktes");
    return (await res.json()).tiers; 
}