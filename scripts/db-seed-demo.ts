import { closePool, loadLocalEnv, migrate, seedCatalogue } from "@twiggy/db";
import { upsertDemoUser } from "../apps/api/src/auth/service.js";

loadLocalEnv();

const email = (process.env.DEMO_EMAIL ?? "demo@example.test").toLowerCase();
const password = process.env.DEMO_PASSWORD ?? "twiggy-demo";

await migrate();
await seedCatalogue();
await upsertDemoUser(email, password);
await closePool();
console.log(`db seed-demo ok: ${email}`);
