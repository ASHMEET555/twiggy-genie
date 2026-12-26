import { closePool, migrate } from "@twiggy/db";

const ran = await migrate();
await closePool();
if (ran.length === 0) {
  console.log("db migrate ok: already up to date");
} else {
  console.log(`db migrate ok: ${ran.join(", ")}`);
}
