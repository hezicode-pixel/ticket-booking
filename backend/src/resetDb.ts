import { pool, withTX } from "./db.js";
import { migrate } from "./migrate.js";

try {
  await migrate();
  await withTX(async (c) => {
    await c.query("TRUNCATE booking_items, bookings");
    await c.query("UPDATE tiers SET available = total");
  });
  console.log(
    "Database reset successfully: All bookings and booking items have been deleted, and all tiers have been reset to their total availability.",
  );
} catch (err) {
  console.error(
    "Error resetting database:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
} finally {
  await pool.end();
}
