import { z } from "zod";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";

import { pool } from "./db.js";
import { config } from "./config.js";
import { AppError } from "./errors.js";
import { listTiers } from "./bookingService.js";
import { getBooking, createBooking } from "./bookingService.js";

const bookingBody = z.object({
  userId: z.string().min(1).max(64),
  items: z
    .array(
      z.object({
        tierId: z.string().min(1),
        quantity: z.number().int().min(1).max(config.maxQuantityPerTier),
      }),
    )
    .min(1),
});

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/api/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1").then(() => {
        res.status(200).send("OK");
        console.log("Health check passed: Database is reachable.");
      });
    } catch (error) {
      console.error("Health check failed:", error);
      res.status(500).send("Internal Server Error");
    }
  });

  app.get("/api/tiers", async (_req, res) => {
    try {
      res.set("Cache-Control", "public, max-age=1");
      res.json({ currency: "USD", tiers: await listTiers() });
    } catch (error) {
      console.error("Error fetching tiers:", error);
      res.status(500).send("Internal Server Error");
    }
  });

  app.post("/api/bookings", async (req, res) => {
    const key = req.header("Idempotency-Key");
    if (!key || key.length > 128) {
      throw new AppError(
        400,
        "Missing_IDEMPOTENCY_KEY",
        "Missing or invalid Idempotency-Key header",
      );
    }

    const parsed = bookingBody.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "INVALID_REQUEST_BODY",
        parsed.error.issues.map((i) => i.message).join("; "),
      );
    }

    const { booking, replayed } = await createBooking({
        idempotencyKey: key,
        ...parsed.data,
        items: parsed.data.items, 
    })

    const status = booking.status === "CONFIRMED" ? (replayed ? 200 : 201) : booking.status === "PENDING" ? 202 : 402;

    res.status(status).json({ booking, replayed });
  });

  app.get("/api/bookings/:id", async (req, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    const booking = id.success ? await getBooking(id.data) : null;
    if(!booking) throw new AppError(404, "BOOKING_NOT_FOUND", "Booking not found");
    res.json({ booking });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
        res.status(err.status).json({ error: {code: err.code, message: err.message, ...err.extra} });
        return;
    }

    console.error(err); 
    res.status(500).json({ error: {code: "INTERNAL", message: "Unexpected server error"}});
  });


  return app;
}
