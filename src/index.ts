import { env } from "./config/env.js";
import { buildApp } from "./app.js";

/**
 * Entry point. The app itself lives in `app.ts` so tests can build the same
 * instance and inject requests into it without opening a port.
 */
async function main() {
  const app = buildApp();

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  app.log.info(`API listening on http://localhost:${env.PORT}`);
}

main().catch((err) => {
  // buildApp/listen failures happen before any request context exists.
  console.error(err);
  process.exit(1);
});
