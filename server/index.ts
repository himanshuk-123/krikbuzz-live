import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { openDb } from "./db.ts";

const db = await openDb(config.databaseUrl);
const app = await createApp({ db, ...config });
app.server.listen(config.port, () => console.log(`Krikbuzz Live is running on http://localhost:${config.port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
