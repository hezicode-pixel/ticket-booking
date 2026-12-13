import {createApp} from "./app.js";

import { config } from "./config.js";
import { migrate } from "./migrate.js";

await migrate();

const server = createApp().listen(config.port, () => {
    console.log(`Server is running on port ${config.port}`);
});

async function shutdown() {
    console.log("Shutting down server...");
    server.close(() => {
        console.log("Server closed.");
        process.exit(0);
    });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);