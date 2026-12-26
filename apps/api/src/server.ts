import { createServer } from "node:http";
import { REQUIRED_EVAL_TOKEN_PATH, REQUIRED_MCP_PATH } from "@twiggy/contracts";

const port = Number(process.env.PORT ?? 3000);

const server = createServer((req, res) => {
  const url = req.url ?? "/";

  if (req.method === "GET" && (url === "/health/live" || url === "/health/ready")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        service: "twiggy-genie",
        phase: "starting-workspace",
      }),
    );
    return;
  }

  if (url === REQUIRED_EVAL_TOKEN_PATH || url === REQUIRED_MCP_PATH) {
    res.writeHead(501, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Required judge endpoints are reserved and not implemented yet.",
        },
      }),
    );
    return;
  }

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: { code: "NOT_FOUND" } }));
});

server.listen(port, "0.0.0.0", () => {
  console.log(`twiggy-genie placeholder listening on ${port}`);
});
