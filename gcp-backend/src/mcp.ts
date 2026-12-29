import crypto from "node:crypto";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { Router } from "express";
import { z } from "zod";

import type { NextFunction, Request, Response } from "express";

import { config } from "./config.js";
import {
  buildChartElements,
  buildElementsFromShapes,
  buildGraphElements,
} from "./excalidrawElements.js";
import {
  deleteDrawing,
  getDrawing,
  listDrawings,
  saveDrawing,
} from "./mcpStore.js";

const safeTokenEquals = (provided: string, expected: string): boolean => {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
};

const requireMcpApiKey = (req: Request, res: Response, next: NextFunction) => {
  if (!config.mcpApiKey) {
    return res.status(503).json({
      error: "MCP endpoint is disabled (MCP_API_KEY is not configured).",
    });
  }

  const header = req.headers.authorization;
  const bearer = header?.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : "";
  const apiKeyHeader =
    typeof req.headers["x-api-key"] === "string"
      ? req.headers["x-api-key"].trim()
      : "";
  const token = bearer || apiKeyHeader;

  if (!token || !safeTokenEquals(token, config.mcpApiKey)) {
    return res.status(401).json({
      error: "Unauthorized: valid Bearer MCP_API_KEY is required.",
    });
  }

  return next();
};

const ShapeSchema = z.object({
  id: z.string().optional(),
  type: z.enum([
    "rectangle",
    "ellipse",
    "diamond",
    "text",
    "arrow",
    "line",
    "frame",
  ]),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  text: z.string().optional(),
  label: z.string().optional(),
  strokeColor: z.string().optional(),
  backgroundColor: z.string().optional(),
  fillStyle: z.enum(["hachure", "cross-hatch", "solid"]).optional(),
  strokeWidth: z.number().optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
  roughness: z.number().optional(),
  opacity: z.number().optional(),
  fontSize: z.number().optional(),
  textAlign: z.enum(["left", "center", "right"]).optional(),
  fromId: z.string().optional(),
  toId: z.string().optional(),
  points: z
    .array(z.array(z.number()).min(2).max(2))
    .optional()
    .describe("Array of [x, y] coordinate pairs"),
  name: z.string().optional(),
});

const GraphNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  type: z.enum(["rectangle", "ellipse", "diamond"]).optional(),
  backgroundColor: z.string().optional(),
  strokeColor: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
});

const GraphEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
  strokeColor: z.string().optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
});

const jsonResult = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

const createExcalidrawMcpServer = (): McpServer => {
  const server = new McpServer({
    name: "excalidraw-personal-workspace",
    version: "1.0.0",
  });

  server.tool(
    "list_drawings",
    "List saved drawings in your personal Excalidraw cloud workspace, optionally filtered by folder or search query.",
    {
      folder: z.string().optional().describe("Exact folder name filter"),
      search: z.string().optional().describe("Substring search on name/folder"),
      limit: z.number().int().positive().max(200).optional(),
    },
    async ({ folder, search, limit }) => {
      const drawings = await listDrawings({ folder, search, limit });
      return jsonResult({ count: drawings.length, drawings });
    },
  );

  server.tool(
    "get_drawing",
    "Read a drawing from your personal Excalidraw workspace, returning its metadata and elements.",
    {
      sceneId: z.string().describe("Drawing ID from list_drawings or create_*"),
      includeRawElements: z
        .boolean()
        .optional()
        .describe("Include full raw Excalidraw element JSON (default false)"),
    },
    async ({ sceneId, includeRawElements }) => {
      const drawing = await getDrawing(sceneId);
      if (!drawing) {
        return {
          isError: true,
          content: [{ type: "text", text: `Drawing "${sceneId}" not found.` }],
        };
      }

      const elementsSummary = drawing.elements.map((el) => ({
        id: el.id,
        type: el.type,
        x: Math.round(el.x),
        y: Math.round(el.y),
        width: Math.round(el.width),
        height: Math.round(el.height),
        ...(el.text ? { text: el.text } : {}),
        ...(el.name ? { name: el.name } : {}),
        ...(el.containerId ? { containerId: el.containerId } : {}),
        ...(el.startBinding?.elementId
          ? { fromId: el.startBinding.elementId }
          : {}),
        ...(el.endBinding?.elementId ? { toId: el.endBinding.elementId } : {}),
      }));

      return jsonResult({
        summary: drawing.summary,
        elements: includeRawElements ? drawing.elements : elementsSummary,
      });
    },
  );

  server.tool(
    "create_drawing",
    "Create a new editable drawing in your Excalidraw workspace using explicit shapes/arrows/text and/or an auto-laid-out nodes+edges graph.",
    {
      name: z.string().describe("Drawing title"),
      folder: z.string().optional().describe("Optional folder name"),
      backgroundColor: z
        .string()
        .optional()
        .describe("Canvas background hex color (default #ffffff)"),
      elements: z
        .array(ShapeSchema)
        .optional()
        .describe(
          "Explicit shapes/text/arrows. Arrows can reference shape IDs via fromId/toId.",
        ),
      nodes: z
        .array(GraphNodeSchema)
        .optional()
        .describe("High-level graph nodes for automatic layered layout"),
      edges: z
        .array(GraphEdgeSchema)
        .optional()
        .describe("Directed edges connecting graph node IDs"),
      direction: z
        .enum(["TB", "LR"])
        .optional()
        .describe("Graph layout direction: TB (top-to-bottom) or LR (left-to-right)"),
    },
    async ({
      name,
      folder,
      backgroundColor,
      elements,
      nodes,
      edges,
      direction,
    }) => {
      const built = [
        ...(nodes && nodes.length > 0
          ? buildGraphElements({
              nodes,
              edges: edges ?? [],
              direction: direction ?? "TB",
            })
          : []),
        ...(elements && elements.length > 0
          ? buildElementsFromShapes(elements)
          : []),
      ];

      const summary = await saveDrawing({
        name,
        folder: folder ?? "",
        elements: built,
        appState: {
          name,
          ...(backgroundColor ? { viewBackgroundColor: backgroundColor } : {}),
        },
        isNew: true,
      });

      return jsonResult({
        created: true,
        ...summary,
      });
    },
  );

  server.tool(
    "create_chart",
    "Create an editable hand-drawn chart (bar, horizontalBar, or line) in Excalidraw from structured data. Can create a new drawing or append into an existing sceneId.",
    {
      name: z.string().describe("Drawing title (used when creating a new drawing)"),
      folder: z.string().optional().describe("Optional folder name"),
      sceneId: z
        .string()
        .optional()
        .describe("If provided, append this chart into an existing drawing"),
      chartType: z.enum(["bar", "horizontalBar", "line"]),
      title: z.string().optional().describe("Chart heading rendered above the plot"),
      xLabel: z.string().optional().describe("X-axis label"),
      yLabel: z.string().optional().describe("Y-axis label"),
      labels: z
        .array(z.string())
        .min(1)
        .describe("Category labels along the primary axis"),
      series: z
        .array(
          z.object({
            name: z.string(),
            values: z.array(z.number()),
            color: z.string().optional(),
          }),
        )
        .min(1)
        .describe("One or more numeric data series matching labels"),
      offsetX: z.number().optional(),
      offsetY: z.number().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
    },
    async ({
      name,
      folder,
      sceneId,
      chartType,
      title,
      xLabel,
      yLabel,
      labels,
      series,
      offsetX,
      offsetY,
      width,
      height,
    }) => {
      const chartElements = buildChartElements({
        chartType,
        title: title ?? name,
        xLabel,
        yLabel,
        labels,
        series,
        offsetX,
        offsetY,
        width,
        height,
      });

      if (sceneId) {
        const existing = await getDrawing(sceneId);
        if (!existing) {
          return {
            isError: true,
            content: [
              { type: "text", text: `Existing drawing "${sceneId}" not found.` },
            ],
          };
        }
        const summary = await saveDrawing({
          sceneId,
          name: existing.summary.name,
          folder: folder ?? existing.summary.folder,
          elements: [...existing.elements, ...chartElements],
          appState: existing.appState,
          fileIds: existing.fileIds,
          isNew: false,
        });
        return jsonResult({ updated: true, addedElements: chartElements.length, ...summary });
      }

      const summary = await saveDrawing({
        name,
        folder: folder ?? "Charts",
        elements: chartElements,
        appState: { name },
        isNew: true,
      });
      return jsonResult({ created: true, ...summary });
    },
  );

  server.tool(
    "update_drawing",
    "Update an existing drawing: append or replace elements, remove elements by ID, add a graph, or rename/move folders.",
    {
      sceneId: z.string().describe("Drawing ID to update"),
      mode: z
        .enum(["append", "replace"])
        .optional()
        .describe("Whether to append new elements or replace all existing elements (default append)"),
      name: z.string().optional().describe("New drawing title"),
      folder: z.string().optional().describe("New folder name"),
      elements: z.array(ShapeSchema).optional(),
      nodes: z.array(GraphNodeSchema).optional(),
      edges: z.array(GraphEdgeSchema).optional(),
      direction: z.enum(["TB", "LR"]).optional(),
      offsetX: z.number().optional(),
      offsetY: z.number().optional(),
      removeElementIds: z
        .array(z.string())
        .optional()
        .describe("Element IDs to remove (also removes bound text labels)"),
    },
    async ({
      sceneId,
      mode = "append",
      name,
      folder,
      elements,
      nodes,
      edges,
      direction,
      offsetX,
      offsetY,
      removeElementIds,
    }) => {
      const existing = await getDrawing(sceneId);
      if (!existing) {
        return {
          isError: true,
          content: [{ type: "text", text: `Drawing "${sceneId}" not found.` }],
        };
      }

      const removeSet = new Set(removeElementIds ?? []);
      const baseElements =
        mode === "replace"
          ? []
          : existing.elements.filter(
              (el) =>
                !removeSet.has(el.id) &&
                !(el.containerId && removeSet.has(el.containerId)),
            );

      const additions = [
        ...(nodes && nodes.length > 0
          ? buildGraphElements({
              nodes,
              edges: edges ?? [],
              direction: direction ?? "TB",
              offsetX: offsetX ?? 0,
              offsetY: offsetY ?? 0,
            })
          : []),
        ...(elements && elements.length > 0
          ? buildElementsFromShapes(elements)
          : []),
      ];

      const nextName = name ?? existing.summary.name;
      const summary = await saveDrawing({
        sceneId,
        name: nextName,
        folder: folder ?? existing.summary.folder,
        elements: [...baseElements, ...additions],
        appState: { ...existing.appState, name: nextName },
        fileIds: existing.fileIds,
        isNew: false,
      });

      return jsonResult({ updated: true, ...summary });
    },
  );

  server.tool(
    "delete_drawing",
    "Delete a drawing from your personal Excalidraw workspace.",
    {
      sceneId: z.string().describe("Drawing ID to delete"),
    },
    async ({ sceneId }) => {
      const deleted = await deleteDrawing(sceneId);
      if (!deleted) {
        return {
          isError: true,
          content: [{ type: "text", text: `Drawing "${sceneId}" not found.` }],
        };
      }
      return jsonResult({ deleted: true, sceneId });
    },
  );

  return server;
};

export const createMcpRouter = (): Router => {
  const router = Router();
  router.use(express.json({ limit: "4mb" }));
  router.use(requireMcpApiKey);

  router.post("/", async (req: Request, res: Response) => {
    const server = createExcalidrawMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("MCP request failed:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal MCP server error" },
          id: null,
        });
      }
    }
  });

  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed (stateless MCP)." },
      id: null,
    });
  };

  router.get("/", methodNotAllowed);
  router.delete("/", methodNotAllowed);

  return router;
};
