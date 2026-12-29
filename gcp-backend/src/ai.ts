import { GoogleGenAI } from "@google/genai";
import express, { Router } from "express";

import type { Request, Response } from "express";

import { requireAIAuth } from "./auth.js";
import { config } from "./config.js";

type IncomingMessage = {
  role: "user" | "assistant";
  content: string;
};

let aiClient: GoogleGenAI | null = null;

const getAIClient = (): GoogleGenAI => {
  if (aiClient) {
    return aiClient;
  }

  if (config.geminiApiKey) {
    aiClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
  } else {
    if (!config.gcpProject) {
      throw new Error(
        "Missing GOOGLE_CLOUD_PROJECT (for Vertex AI) or GEMINI_API_KEY.",
      );
    }
    aiClient = new GoogleGenAI({
      vertexai: true,
      project: config.gcpProject,
      location: config.gcpLocation,
    });
  }

  return aiClient;
};

const TEXT_TO_DIAGRAM_SYSTEM_PROMPT = `You are an expert diagram generator for Excalidraw.
Convert the user's request into valid Mermaid diagram syntax (such as flowchart TD/LR, sequenceDiagram, classDiagram, stateDiagram-v2, or erDiagram).

Strict rules:
1. Output ONLY raw Mermaid syntax. Do NOT include markdown code fences (\`\`\`), language labels, or any prose before or after the diagram.
2. Prefer flowchart TD/LR, sequenceDiagram, classDiagram, or erDiagram—types well-supported by Excalidraw's Mermaid parser.
3. Quote node labels containing special characters like parentheses, brackets, colons, or quotes, e.g. A["API Gateway (HTTPS)"].
4. Keep diagrams clean, well-structured, and easy to read.
5. If the user asks to refine an existing diagram from earlier turns, output the complete updated Mermaid diagram.`;

const DIAGRAM_TO_CODE_SYSTEM_PROMPT = `You are an expert frontend engineer converting a hand-drawn Excalidraw wireframe into clean, working HTML/CSS/JS.

Strict rules:
1. Output ONLY a single complete, self-contained HTML document starting with <!DOCTYPE html>.
2. Do NOT wrap the output in markdown code fences (\`\`\`) or add any explanation text.
3. You may use Tailwind CSS via CDN (<script src="https://cdn.tailwindcss.com"></script>) plus clean inline CSS/JS so the preview renders immediately in an iframe.
4. Match the layout, labels, hierarchy, and color theme (light or dark) shown in the sketch.`;

const writeSSE = (res: Response, payload: unknown) => {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
};

const initSSE = (res: Response) => {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
};

/**
 * Strips leading ```lang\n and trailing ``` fences while streaming chunks
 * so Excalidraw's Mermaid parser and HTML iframe never see markdown wrappers.
 */
const createFenceStripper = (onEmit: (delta: string) => void) => {
  let started = false;
  let headBuffer = "";
  let tailBuffer = "";

  const emitWithTailHold = (text: string) => {
    tailBuffer += text;
    // Hold back up to 6 chars in case a closing ``` is split across chunks
    if (tailBuffer.length > 6) {
      const safe = tailBuffer.slice(0, tailBuffer.length - 6);
      tailBuffer = tailBuffer.slice(tailBuffer.length - 6);
      onEmit(safe);
    }
  };

  return {
    push(chunk: string) {
      if (!started) {
        headBuffer += chunk;
        // Wait until we can decide whether a leading ```lang\n fence exists
        if (headBuffer.startsWith("```") && !headBuffer.includes("\n")) {
          return;
        }
        if (headBuffer.length < 3 && "`".repeat(headBuffer.length) === headBuffer) {
          return;
        }
        started = true;
        const cleaned = headBuffer.replace(/^```[a-zA-Z0-9_-]*\r?\n/, "");
        headBuffer = "";
        if (cleaned) {
          emitWithTailHold(cleaned);
        }
        return;
      }

      emitWithTailHold(chunk);
    },
    flush() {
      const remaining = (started ? "" : headBuffer) + tailBuffer;
      const cleaned = remaining
        .replace(/^```[a-zA-Z0-9_-]*\r?\n/, "")
        .replace(/\r?\n?```\s*$/, "");
      if (cleaned) {
        onEmit(cleaned);
      }
    },
  };
};

const parseDataUrl = (
  dataUrl: string,
): { mimeType: string; data: string } | null => {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) {
    return null;
  }
  return { mimeType: match[1], data: match[2] };
};

export const createAIRouter = (): Router => {
  const router = Router();
  router.use(express.json({ limit: "10mb" }));
  router.use(requireAIAuth);

  router.post(
    "/text-to-diagram/chat-streaming",
    async (req: Request, res: Response) => {
      const messages = req.body?.messages as IncomingMessage[] | undefined;
      if (!Array.isArray(messages) || messages.length === 0) {
        return res
          .status(400)
          .json({ statusCode: 400, message: "messages array is required" });
      }

      initSSE(res);

      let clientDisconnected = false;
      req.on("close", () => {
        clientDisconnected = true;
      });

      try {
        const ai = getAIClient();
        const contents = messages.map((msg) => ({
          role: msg.role === "assistant" ? "model" : "user",
          parts: [{ text: String(msg.content ?? "") }],
        }));

        const stream = await ai.models.generateContentStream({
          model: config.aiTextModel,
          contents,
          config: {
            systemInstruction: TEXT_TO_DIAGRAM_SYSTEM_PROMPT,
            temperature: 0.2,
          },
        });

        const stripper = createFenceStripper((delta) => {
          if (!clientDisconnected) {
            writeSSE(res, { type: "content", delta });
          }
        });

        for await (const chunk of stream) {
          if (clientDisconnected) {
            break;
          }
          if (chunk.text) {
            stripper.push(chunk.text);
          }
        }

        if (!clientDisconnected) {
          stripper.flush();
          writeSSE(res, { type: "done", finishReason: "stop" });
          res.write("data: [DONE]\n\n");
          res.end();
        }
      } catch (error: any) {
        console.error("Text-to-diagram generation failed:", error);
        if (!clientDisconnected) {
          writeSSE(res, {
            type: "error",
            error: {
              message: error?.message || "AI generation failed",
              status: 500,
            },
          });
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }
    },
  );

  router.post(
    "/diagram-to-code/generate-streaming",
    async (req: Request, res: Response) => {
      const { texts, image, theme } = req.body ?? {};
      if (typeof image !== "string" || !image) {
        return res
          .status(400)
          .json({ statusCode: 400, message: "image data URL is required" });
      }

      const parsedImage = parseDataUrl(image);
      if (!parsedImage) {
        return res
          .status(400)
          .json({ statusCode: 400, message: "Invalid image data URL" });
      }

      initSSE(res);

      let clientDisconnected = false;
      req.on("close", () => {
        clientDisconnected = true;
      });

      try {
        const ai = getAIClient();
        const promptParts = [
          {
            inlineData: {
              mimeType: parsedImage.mimeType,
              data: parsedImage.data,
            },
          },
          {
            text: `Convert this wireframe into a clean, responsive HTML page.\nTheme: ${
              theme === "dark" ? "dark" : "light"
            }.\nText extracted from sketch:\n${String(texts ?? "")}`,
          },
        ];

        const stream = await ai.models.generateContentStream({
          model: config.aiCodeModel,
          contents: [{ role: "user", parts: promptParts }],
          config: {
            systemInstruction: DIAGRAM_TO_CODE_SYSTEM_PROMPT,
            temperature: 0.3,
          },
        });

        const stripper = createFenceStripper((delta) => {
          if (!clientDisconnected) {
            writeSSE(res, { type: "content", delta });
          }
        });

        for await (const chunk of stream) {
          if (clientDisconnected) {
            break;
          }
          if (chunk.text) {
            stripper.push(chunk.text);
          }
        }

        if (!clientDisconnected) {
          stripper.flush();
          writeSSE(res, { type: "done", finishReason: "stop" });
          res.write("data: [DONE]\n\n");
          res.end();
        }
      } catch (error: any) {
        console.error("Diagram-to-code generation failed:", error);
        if (!clientDisconnected) {
          writeSSE(res, {
            type: "error",
            error: {
              message: error?.message || "AI diagram-to-code failed",
              status: 500,
            },
          });
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }
    },
  );

  return router;
};
