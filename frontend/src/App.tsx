import { useCallback, useEffect, useMemo, useState, useRef } from "react";

import { fetchTiers, Tier } from "./api";
import { formatUsd } from "./format";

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

export function App() {
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});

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

  function setQty(tier: Tier, q: number) {
    const max = Math.min(MAX_PER_TIER, tier.available);
    setQuantities((prev) => ({
      ...prev,
      [tier.id]: Math.max(0, Math.min(q, max)),
    }));
    idempotencyKey.current = null;
  }

  const userId = useMemo(getMockUserId, []);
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



    </main>
  );
}
