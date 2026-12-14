import {createApp} from "./app.js";
import { expireStaleBooking } from "./bookingService.js";

import { config } from "./config.js";
import { migrate } from "./migrate.js";

await migrate();

const server = createApp().listen(config.port, () => {
    console.log(`Server is running on port ${config.port}`);
});

const reaper  = setInterval(() => {
    expireStaleBooking()
    .then((n) => n > 0 && console.log(`Released ${n} expired reservation(s)`))
    .catch((e) => console.error("reaper failed", e));
}, 15_000);

async function shutdown() {
    clearInterval(reaper)
    console.log("Shutting down server...");
    server.close(() => {
        console.log("Server closed.");
        process.exit(0);
    });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);