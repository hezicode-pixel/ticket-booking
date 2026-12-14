import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        globalSetup: ["./test/globalSetup.ts"],
        fileParallelism: false,
        env: {
            DATABASE_URL: "postgres://ticket_admin:admin@123@localhost:5432/tickets_test",
            PAYMENT_LATENCY_MS: "0",
            PAYMENT_FAILURE_RATE: "0"
        }
    }
})