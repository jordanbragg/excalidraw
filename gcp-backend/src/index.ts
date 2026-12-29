import http from "node:http";

import cors from "cors";
import express from "express";

import { createAIRouter } from "./ai.js";
import { attachCollabServer } from "./collab.js";
import { config, isOriginAllowed } from "./config.js";
import { createMcpRouter } from "./mcp.js";
import { createShareLinksRouter } from "./shareLinks.js";

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", true);

app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin not allowed: ${origin}`));
      }
    },
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Accept",
      "X-API-Key",
      "Mcp-Session-Id",
    ],
    credentials: true,
  }),
);

// Avoid `/healthz` — Google Front End (Cloud Run) reserves `/*z` paths at the edge.
app.get("/health", (_req, res) => {
  res.status(200).json({
    ok: true,
    storage: config.gcsBucket ? "gcs" : "local",
    authAllRequired: config.requireAuthAll,
    aiAuthRequired: config.requireAuthForAI,
    mcpEnabled: Boolean(config.mcpApiKey),
  });
});

app.use("/api/v2", createShareLinksRouter());
app.use("/v1/ai", createAIRouter());
app.use("/mcp", createMcpRouter());

const server = http.createServer(app);
attachCollabServer(server);

server.listen(config.port, () => {
  console.log(
    `Excalidraw GCP backend listening on port ${config.port} (storage=${
      config.gcsBucket || "local"
    }, aiAuth=${config.requireAuthForAI})`,
  );
});

const shutdown = (signal: string) => {
  console.log(`Received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
