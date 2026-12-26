import { loadLocalEnv } from "@twiggy/db";
import { createGenieServer } from "./http.js";

loadLocalEnv();

const port = Number(process.env.PORT ?? 3000);
const server = createGenieServer();

server.listen(port, "0.0.0.0", () => {
  console.log(`twiggy-genie listening on ${port}`);
});
