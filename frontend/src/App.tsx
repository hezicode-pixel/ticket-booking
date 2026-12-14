import { useCallback, useEffect, useMemo, useState, useRef } from "react";

import { fetchTiers, Tier, Booking, createBooking } from "./api";
import { formatUsd } from "./format";
import { ApiError } from "./error";

const MAX_PER_TIER = 10;

// Mock User generator
function getMockUserId(): string {
  let id = localStorage.getItem("mockUserId");
  if (!id) {
    id = `user-${crypto.randomUUID().slice(0, 8)}`;
    localStorage.setItem("mockUserId", id);
  }

  return id;
}

type Result =
  | { kind: "success"; booking: Booking }
  | { kind: "error"; message: string }
  | null;

export function App() {
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<Result>(null);

  const userId = useMemo(getMockUserId, []);
  const idempotencyKey = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setTiers(await fetchTiers());
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Failed to load tickets");
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000); //Polling
    return () => clearInterval(t);
  }, [refresh]);

  const items = Object.entries(quantities)
    .filter(([, q]) => q > 0)
    .map(([tierId, quantity]) => ({ tierId, quantity }));

  const totalCents = items.reduce(
    (sum, it) =>
      sum +
      (tiers.find((t) => t.id === it.tierId)?.priceCents ?? 0) * it.quantity,
    0,
  );

  function setQty(tier: Tier, q: number) {
    const max = Math.min(MAX_PER_TIER, tier.available);
    setQuantities((prev) => ({
      ...prev,
      [tier.id]: Math.max(0, Math.min(q, max)),
    }));
    idempotencyKey.current = null;
  }

  async function submit() {
    if (items.length === 0 || submitting) return;
    setSubmitting(true);
    setResult(null);
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      const booking = await createBooking({
        idempotencyKey: idempotencyKey.current,
        userId,
        items,
        paymentOutcome: simulateFailure ? "fail" : undefined,
      });
      idempotencyKey.current = null;
      if (booking.status === "CONFIRMED") {
        setResult({ kind: "success", booking });
        setQuantities({});
      } else {
        setResult({
          kind: "error",
          message:
            booking.failureReason ??
            "Payment has failed. Please contact your vender",
        });
      }
    } catch (e) {
      if (e instanceof ApiError) {
        idempotencyKey.current = null;
        setResult({
          kind: "error",
          message:
            e.code === "SOLD_OUT"
              ? "Sorry, someone just bough tickets. Availabiltiy has been updated"
              : e.message,
        });
      } else {
        setResult({
          kind: "error",
          message:
            "Network problem. PLease try again - you will not be charged twice",
        });
      }
    } finally {
      setSubmitting(false);
      refresh();
    }
  }

  return (
    <main className="container">
      <header>
        <h1>🎵 Concert Tickets </h1>
        <p className="muted">
          Signed in as <code>{userId}</code> (mock) - All prices in USD
        </p>
      </header>

      {loadError && <div className="banner error">{loadError}</div>}
      <section className="tiers">
        {tiers.map((tier) => {
          const soldOut = tier.available === 0;
          const qty = quantities[tier.id] ?? 0;
          return (
            <article
              key={tier.id}
              className={`tier ${soldOut ? "sold-out" : ""}`}
            >
              <div>
                <h2>{tier.name}</h2>
                <p className="price">{formatUsd(tier.priceCents)}</p>
                <p className="muted">
                  {soldOut
                    ? "Sold Out"
                    : `${tier.available} of ${tier.total} left`}
                </p>
              </div>

              <div className="stepper">
                <button
                  disabled={soldOut || qty === 0}
                  onClick={() => setQty(tier, qty - 1)}
                  aria-label={`Remove one ${tier.name}`}
                >
                  -
                </button>
                <span aria-live="polite">{qty}</span>
                <button
                  disabled={
                    soldOut || qty >= Math.min(MAX_PER_TIER, tier.available)
                  }
                  onClick={() => setQty(tier, qty + 1)}
                  aria-label={`Add one ${tier.name}`}
                >
                  +
                </button>
              </div>
            </article>
          );
        })}
      </section>

      <section className="summary">
        <div>
          <strong>Total: {formatUsd(totalCents)}</strong>
          <label className="muted">
            <input
              type="checkbox"
              checked={simulateFailure}
              onChange={(e) => setSimulateFailure(e.target.checked)}
            />{" "}
            Simulate payment Failure
          </label>
        </div>
        <button
          className="primary"
          disabled={items.length === 0 || submitting}
          onClick={submit}
        >
          {submitting ? "Processing..." : "Book tickets"}
        </button>
      </section>

      {result?.kind === "success" && (
        <div className="banner success" role="status">
          <strong>Booking confirmed!!</strong> Reference{" "}
          <code>{result.booking.id}</code>
          <ul>
            {result.booking.items.map((i) => (
              <li key={i.tierId}>
                {i.quantity} *{" "}
                {tiers.find((t) => t.id === i.tierId)?.name ?? i.tierId} -{" "}
                {formatUsd(i.quantity * i.unitPriceCents)}
              </li>
            ))}
          </ul>
          Total charged: {formatUsd(result.booking.totalCents)}
        </div>
      )}

      {result?.kind === "error" && (
        <div className="banner error" role="alert">
          {result.message}
        </div>
      )}
    </main>
  );
}
