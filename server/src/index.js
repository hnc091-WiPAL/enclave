import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { config } from "./config.js";
import { ensureDemoSpaces, sweep } from "./db.js";
import { authRouter } from "./auth.js";
import { apiRouter } from "./api.js";
import { attachGateway } from "./gateway.js";

const app = express();
app.use(express.json({ limit: "512kb" }));
app.use((req, res, next) =>
  cors({
    origin: (origin, cb) => {
      // Allow: no Origin (curl / same-origin GET), configured client origins,
      // and same-origin requests (Origin host matches the request's own Host —
      // the case when the server itself serves the built client in production).
      if (!origin || config.origins.includes(origin)) return cb(null, true);
      try {
        if (new URL(origin).host === req.headers.host) return cb(null, true);
      } catch {}
      cb(new Error("origin_not_allowed"));
    },
    credentials: true,
  })(req, res, next)
);

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, service: "enclave", time: Date.now() })
);

// Hand the client its key-derivation defaults for a brand-new account.
app.get("/api/kdf-params", (_req, res) => res.json({ kdf: config.kdf }));

app.use("/api/auth", authRouter);
app.use("/api", apiRouter);

// In production, serve the built client (client/dist) from this process so a
// single deployment hosts the whole app. `npm run build` creates it.
const clientDist = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "..", "client", "dist"
);
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  // SPA fallback: any non-API, non-WS GET serves index.html.
  app.get(/^\/(?!api\/|ws).*/, (_req, res) =>
    res.sendFile(path.join(clientDist, "index.html"))
  );
}

app.use((err, _req, res, _next) => {
  if (err?.message === "origin_not_allowed")
    return res.status(403).json({ error: "origin_not_allowed" });
  console.error(err);
  res.status(500).json({ error: "internal_error" });
});

const server = http.createServer(app);
const gateway = attachGateway(server);
app.locals.gateway = gateway;

ensureDemoSpaces();
sweep();
setInterval(sweep, 60_000).unref();

server.listen(config.port, () => {
  console.log(`\n🔐 Enclave gateway on http://localhost:${config.port}`);
  console.log(`   WebSocket:   ws://localhost:${config.port}/ws`);
  console.log(`   CORS origin: ${config.origins.join(", ")}\n`);
});
