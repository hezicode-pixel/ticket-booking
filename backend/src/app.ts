import express from "express";
import { pool } from "./db.js";

export function createApp() { 
    const app = express();
    
    app.get("/health", async (_req, res) => {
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

    return app;
}