import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({
    connectionString: config.databaseURL,
    max: 10, // maximum number of clients in the pool
});

export async function withTX<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
}