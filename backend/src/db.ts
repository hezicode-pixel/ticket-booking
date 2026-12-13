import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({
    connectionString: config.databaseURL,
    max: 10, // maximum number of clients in the pool
});