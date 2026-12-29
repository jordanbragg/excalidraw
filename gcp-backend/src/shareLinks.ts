import fs from "node:fs/promises";
import path from "node:path";

import { Storage } from "@google-cloud/storage";
import express, { Router } from "express";
import { nanoid } from "nanoid";

import type { NextFunction, Request, Response } from "express";

import { requireShareAuth } from "./auth.js";
import { config } from "./config.js";

const ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;
const SHARE_PREFIX = "shareLinks/v2";

const storage = config.gcsBucket ? new Storage() : null;
const bucket = storage && config.gcsBucket ? storage.bucket(config.gcsBucket) : null;

const saveShareBlob = async (id: string, data: Buffer): Promise<void> => {
  if (bucket) {
    await bucket.file(`${SHARE_PREFIX}/${id}`).save(data, {
      resumable: false,
      contentType: "application/octet-stream",
      metadata: {
        cacheControl: "public, max-age=31536000, immutable",
      },
    });
    return;
  }

  await fs.mkdir(config.localShareDir, { recursive: true });
  await fs.writeFile(path.join(config.localShareDir, id), data);
};

const loadShareBlob = async (id: string): Promise<Buffer | null> => {
  if (bucket) {
    const file = bucket.file(`${SHARE_PREFIX}/${id}`);
    const [exists] = await file.exists();
    if (!exists) {
      return null;
    }
    const [contents] = await file.download();
    return contents;
  }

  try {
    return await fs.readFile(path.join(config.localShareDir, id));
  } catch (error: any) {
    if (error?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
};

export const createShareLinksRouter = (): Router => {
  const router = Router();
  router.use(requireShareAuth);

  // Excalidraw's fetch(BACKEND_V2_POST, { body: payload.buffer }) omits Content-Type,
  // and `type: "*/*"` skips headerless requests in body-parser — `() => true` parses them.
  const rawBodyParser = express.raw({
    type: () => true,
    limit: config.maxShareBytes,
  });

  const handlePost = async (req: Request, res: Response) => {
    try {
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        return res.status(400).json({ message: "Empty payload" });
      }
      if (body.length > config.maxShareBytes) {
        return res.status(413).json({ error_class: "RequestTooLargeError" });
      }

      const id = nanoid(16);
      await saveShareBlob(id, body);
      return res.status(200).json({ id });
    } catch (error) {
      console.error("Failed to save share link:", error);
      return res.status(500).json({ message: "Failed to save share link" });
    }
  };

  router.post("/post", rawBodyParser, handlePost);
  router.post("/post/", rawBodyParser, handlePost);

  router.get("/:id", async (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (!ID_PATTERN.test(id)) {
      return res.status(400).json({ message: "Invalid share ID" });
    }

    try {
      const blob = await loadShareBlob(id);
      if (!blob) {
        return res.status(404).json({ message: "Share link not found" });
      }

      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      return res.status(200).send(blob);
    } catch (error) {
      console.error("Failed to load share link:", error);
      return res.status(500).json({ message: "Failed to load share link" });
    }
  });

  // Translate Express payload-too-large errors to Excalidraw's expected JSON format
  router.use(
    (error: any, _req: Request, res: Response, next: NextFunction) => {
      if (error?.type === "entity.too.large" || error?.status === 413) {
        return res.status(413).json({ error_class: "RequestTooLargeError" });
      }
      return next(error);
    },
  );

  return router;
};
