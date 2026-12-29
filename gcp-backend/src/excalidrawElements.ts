import { nanoid } from "nanoid";

export type ExcalidrawElement = Record<string, any> & {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ShapeInput = {
  id?: string;
  type: "rectangle" | "ellipse" | "diamond" | "text" | "arrow" | "line" | "frame";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  label?: string;
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: "hachure" | "cross-hatch" | "solid";
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  roughness?: number;
  opacity?: number;
  fontSize?: number;
  textAlign?: "left" | "center" | "right";
  fromId?: string;
  toId?: string;
  points?: number[][];
  name?: string;
};

export type GraphNodeInput = {
  id: string;
  label: string;
  type?: "rectangle" | "ellipse" | "diamond";
  backgroundColor?: string;
  strokeColor?: string;
  width?: number;
  height?: number;
};

export type GraphEdgeInput = {
  from: string;
  to: string;
  label?: string;
  strokeColor?: string;
  strokeStyle?: "solid" | "dashed" | "dotted";
};

export type ChartSeriesInput = {
  name: string;
  values: number[];
  color?: string;
};

export type ChartSpecInput = {
  chartType: "bar" | "horizontalBar" | "line";
  title?: string;
  xLabel?: string;
  yLabel?: string;
  labels: string[];
  series: ChartSeriesInput[];
  offsetX?: number;
  offsetY?: number;
  width?: number;
  height?: number;
};

const PALETTE = [
  "#4c6ef5", // indigo
  "#2f9e44", // green
  "#f08c00", // amber
  "#e03131", // red
  "#9c36b5", // purple
  "#0c8599", // cyan
  "#d6336c", // pink
  "#495057", // slate
];

const randomSeed = () => Math.floor(Math.random() * 2_000_000_000) + 1;

const estimateTextBox = (text: string, fontSize: number) => {
  const lines = text.split("\n");
  const maxChars = Math.max(1, ...lines.map((l) => l.length));
  const width = Math.max(20, Math.ceil(maxChars * fontSize * 0.62));
  const height = Math.max(fontSize * 1.25, Math.ceil(lines.length * fontSize * 1.25));
  return { width, height };
};

const makeBase = (
  type: string,
  overrides: Record<string, any>,
): ExcalidrawElement => ({
  id: overrides.id || nanoid(12),
  type,
  x: 0,
  y: 0,
  width: 160,
  height: 70,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  seed: randomSeed(),
  version: 1,
  versionNonce: randomSeed(),
  isDeleted: false,
  boundElements: null,
  updated: Date.now(),
  link: null,
  locked: false,
  ...overrides,
});

const makeTextElement = (opts: {
  x: number;
  y: number;
  text: string;
  fontSize?: number;
  strokeColor?: string;
  textAlign?: "left" | "center" | "right";
  verticalAlign?: "top" | "middle";
  containerId?: string | null;
  width?: number;
  height?: number;
  id?: string;
}): ExcalidrawElement => {
  const fontSize = opts.fontSize ?? 18;
  const measured = estimateTextBox(opts.text, fontSize);
  return makeBase("text", {
    id: opts.id || nanoid(12),
    x: opts.x,
    y: opts.y,
    width: opts.width ?? measured.width,
    height: opts.height ?? measured.height,
    strokeColor: opts.strokeColor ?? "#1e1e1e",
    backgroundColor: "transparent",
    text: opts.text,
    originalText: opts.text,
    fontSize,
    fontFamily: 5, // Excalifont
    textAlign: opts.textAlign ?? (opts.containerId ? "center" : "left"),
    verticalAlign: opts.verticalAlign ?? (opts.containerId ? "middle" : "top"),
    containerId: opts.containerId ?? null,
    autoResize: true,
    lineHeight: 1.25,
  });
};

const attachLabel = (
  container: ExcalidrawElement,
  label: string,
  fontSize = 18,
): ExcalidrawElement => {
  const measured = estimateTextBox(label, fontSize);
  const textEl = makeTextElement({
    x: container.x + (container.width - measured.width) / 2,
    y: container.y + (container.height - measured.height) / 2,
    width: measured.width,
    height: measured.height,
    text: label,
    fontSize,
    strokeColor: container.strokeColor,
    textAlign: "center",
    verticalAlign: "middle",
    containerId: container.id,
  });
  const existing = Array.isArray(container.boundElements)
    ? container.boundElements
    : [];
  container.boundElements = [...existing, { id: textEl.id, type: "text" }];
  return textEl;
};

const createLineOrArrow = (opts: {
  id?: string;
  type: "arrow" | "line";
  x: number;
  y: number;
  points: [number, number][];
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  roughness?: number;
  startBinding?: Record<string, any> | null;
  endBinding?: Record<string, any> | null;
  endArrowhead?: "arrow" | null;
}): ExcalidrawElement => {
  const xs = opts.points.map((p) => p[0]);
  const ys = opts.points.map((p) => p[1]);
  const width = Math.max(1, Math.max(...xs) - Math.min(...xs));
  const height = Math.max(1, Math.max(...ys) - Math.min(...ys));

  return makeBase(opts.type, {
    id: opts.id || nanoid(12),
    x: opts.x,
    y: opts.y,
    width,
    height,
    strokeColor: opts.strokeColor ?? "#1e1e1e",
    strokeWidth: opts.strokeWidth ?? 2,
    strokeStyle: opts.strokeStyle ?? "solid",
    roughness: opts.roughness ?? 1,
    roundness: { type: 2 },
    points: opts.points,
    lastCommittedPoint: null,
    startBinding: opts.startBinding ?? null,
    endBinding: opts.endBinding ?? null,
    startArrowhead: null,
    endArrowhead: opts.type === "arrow" ? opts.endArrowhead ?? "arrow" : null,
    ...(opts.type === "arrow" ? { elbowed: false } : {}),
  });
};

const connectShapesWithArrow = (
  fromEl: ExcalidrawElement,
  toEl: ExcalidrawElement,
  opts: {
    id?: string;
    label?: string;
    strokeColor?: string;
    strokeStyle?: "solid" | "dashed" | "dotted";
    strokeWidth?: number;
  } = {},
): ExcalidrawElement[] => {
  const fromCx = fromEl.x + fromEl.width / 2;
  const fromCy = fromEl.y + fromEl.height / 2;
  const toCx = toEl.x + toEl.width / 2;
  const toCy = toEl.y + toEl.height / 2;
  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  let startX: number;
  let startY: number;
  let endX: number;
  let endY: number;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const dir = dx >= 0 ? 1 : -1;
    startX = fromCx + (dir * fromEl.width) / 2;
    startY = fromCy;
    endX = toCx - (dir * toEl.width) / 2;
    endY = toCy;
  } else {
    const dir = dy >= 0 ? 1 : -1;
    startX = fromCx;
    startY = fromCy + (dir * fromEl.height) / 2;
    endX = toCx;
    endY = toCy - (dir * toEl.height) / 2;
  }

  const arrow = createLineOrArrow({
    id: opts.id,
    type: "arrow",
    x: startX,
    y: startY,
    points: [
      [0, 0],
      [endX - startX, endY - startY],
    ],
    strokeColor: opts.strokeColor ?? "#1e1e1e",
    strokeStyle: opts.strokeStyle ?? "solid",
    strokeWidth: opts.strokeWidth ?? 2,
    startBinding: { elementId: fromEl.id, focus: 0, gap: 6 },
    endBinding: { elementId: toEl.id, focus: 0, gap: 6 },
  });

  fromEl.boundElements = [
    ...(Array.isArray(fromEl.boundElements) ? fromEl.boundElements : []),
    { id: arrow.id, type: "arrow" },
  ];
  toEl.boundElements = [
    ...(Array.isArray(toEl.boundElements) ? toEl.boundElements : []),
    { id: arrow.id, type: "arrow" },
  ];

  const out: ExcalidrawElement[] = [arrow];
  if (opts.label) {
    const midX = startX + (endX - startX) / 2;
    const midY = startY + (endY - startY) / 2;
    const measured = estimateTextBox(opts.label, 14);
    const labelEl = makeTextElement({
      x: midX - measured.width / 2,
      y: midY - measured.height / 2,
      width: measured.width,
      height: measured.height,
      text: opts.label,
      fontSize: 14,
      strokeColor: opts.strokeColor ?? "#1e1e1e",
      textAlign: "center",
      verticalAlign: "middle",
      containerId: arrow.id,
    });
    arrow.boundElements = [{ id: labelEl.id, type: "text" }];
    out.push(labelEl);
  }
  return out;
};

/**
 * Converts concise shape/text/arrow descriptions into valid Excalidraw elements.
 */
export const buildElementsFromShapes = (
  shapes: ShapeInput[],
): ExcalidrawElement[] => {
  const result: ExcalidrawElement[] = [];
  const byId = new Map<string, ExcalidrawElement>();
  const pendingArrows: ShapeInput[] = [];

  for (const item of shapes) {
    if (item.type === "arrow" && (item.fromId || item.toId)) {
      pendingArrows.push(item);
      continue;
    }

    if (item.type === "text") {
      const textEl = makeTextElement({
        id: item.id,
        x: item.x ?? 0,
        y: item.y ?? 0,
        text: item.text ?? item.label ?? "",
        fontSize: item.fontSize ?? 20,
        strokeColor: item.strokeColor ?? "#1e1e1e",
        textAlign: item.textAlign ?? "left",
        width: item.width,
        height: item.height,
      });
      byId.set(textEl.id, textEl);
      result.push(textEl);
      continue;
    }

    if (item.type === "arrow" || item.type === "line") {
      const pts: [number, number][] =
        item.points && item.points.length >= 2
          ? item.points.map((p) => [p[0] ?? 0, p[1] ?? 0])
          : [
              [0, 0],
              [item.width ?? 140, item.height ?? 0],
            ];
      const lineEl = createLineOrArrow({
        id: item.id,
        type: item.type,
        x: item.x ?? 0,
        y: item.y ?? 0,
        points: pts,
        strokeColor: item.strokeColor,
        strokeWidth: item.strokeWidth,
        strokeStyle: item.strokeStyle,
        roughness: item.roughness,
      });
      byId.set(lineEl.id, lineEl);
      result.push(lineEl);
      if (item.label && item.type === "arrow") {
        const last = pts[pts.length - 1];
        const measured = estimateTextBox(item.label, 14);
        const labelEl = makeTextElement({
          x: lineEl.x + last[0] / 2 - measured.width / 2,
          y: lineEl.y + last[1] / 2 - measured.height / 2,
          text: item.label,
          fontSize: 14,
          strokeColor: lineEl.strokeColor,
          containerId: lineEl.id,
        });
        lineEl.boundElements = [{ id: labelEl.id, type: "text" }];
        result.push(labelEl);
      }
      continue;
    }

    if (item.type === "frame") {
      const frameEl = makeBase("frame", {
        id: item.id,
        x: item.x ?? 0,
        y: item.y ?? 0,
        width: item.width ?? 500,
        height: item.height ?? 350,
        name: item.name ?? item.label ?? "Frame",
      });
      byId.set(frameEl.id, frameEl);
      result.push(frameEl);
      continue;
    }

    const labelText = item.label ?? item.text;
    const fontSize = item.fontSize ?? 18;
    const measured = labelText
      ? estimateTextBox(labelText, fontSize)
      : { width: 120, height: 40 };

    const shapeEl = makeBase(item.type, {
      id: item.id,
      x: item.x ?? 0,
      y: item.y ?? 0,
      width: item.width ?? Math.max(160, measured.width + 40),
      height:
        item.height ??
        Math.max(item.type === "diamond" ? 96 : 64, measured.height + 28),
      strokeColor: item.strokeColor ?? "#1e1e1e",
      backgroundColor: item.backgroundColor ?? "#e7f5ff",
      fillStyle: item.fillStyle ?? "solid",
      strokeWidth: item.strokeWidth ?? 2,
      strokeStyle: item.strokeStyle ?? "solid",
      roughness: item.roughness ?? 1,
      opacity: item.opacity ?? 100,
      roundness: item.type === "rectangle" ? { type: 3 } : null,
    });

    byId.set(shapeEl.id, shapeEl);
    result.push(shapeEl);
    if (labelText) {
      result.push(attachLabel(shapeEl, labelText, fontSize));
    }
  }

  for (const arrowSpec of pendingArrows) {
    const fromEl = arrowSpec.fromId ? byId.get(arrowSpec.fromId) : undefined;
    const toEl = arrowSpec.toId ? byId.get(arrowSpec.toId) : undefined;
    if (fromEl && toEl) {
      result.push(
        ...connectShapesWithArrow(fromEl, toEl, {
          id: arrowSpec.id,
          label: arrowSpec.label ?? arrowSpec.text,
          strokeColor: arrowSpec.strokeColor,
          strokeStyle: arrowSpec.strokeStyle,
          strokeWidth: arrowSpec.strokeWidth,
        }),
      );
    }
  }

  return result;
};

/**
 * Auto-lays out a directed graph (flowchart / architecture diagram) into layers
 * using BFS topological levels, then builds shapes + bound arrows.
 */
export const buildGraphElements = ({
  nodes,
  edges,
  direction = "TB",
  offsetX = 0,
  offsetY = 0,
}: {
  nodes: GraphNodeInput[];
  edges: GraphEdgeInput[];
  direction?: "TB" | "LR";
  offsetX?: number;
  offsetY?: number;
}): ExcalidrawElement[] => {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const node of nodes) {
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }
  for (const edge of edges) {
    if (adj.has(edge.from) && inDegree.has(edge.to)) {
      adj.get(edge.from)!.push(edge.to);
      inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
    }
  }

  const level = new Map<string, number>();
  const queue: string[] = [];
  for (const node of nodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      level.set(node.id, 0);
      queue.push(node.id);
    }
  }
  if (queue.length === 0 && nodes.length > 0) {
    level.set(nodes[0].id, 0);
    queue.push(nodes[0].id);
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const currLevel = level.get(current) ?? 0;
    for (const next of adj.get(current) ?? []) {
      if (!level.has(next)) {
        level.set(next, currLevel + 1);
        queue.push(next);
      }
    }
  }
  for (const node of nodes) {
    if (!level.has(node.id)) {
      level.set(node.id, 0);
    }
  }

  const layers = new Map<number, GraphNodeInput[]>();
  for (const node of nodes) {
    const lv = level.get(node.id) ?? 0;
    const list = layers.get(lv) ?? [];
    list.push(node);
    layers.set(lv, list);
  }

  const shapeInputs: ShapeInput[] = [];
  const gapX = 240;
  const gapY = 140;

  const sortedLevels = Array.from(layers.keys()).sort((a, b) => a - b);
  for (const lv of sortedLevels) {
    const group = layers.get(lv)!;
    const totalSpan = group.length - 1;
    group.forEach((node, idx) => {
      const centered = idx - totalSpan / 2;
      const x =
        direction === "TB"
          ? offsetX + centered * gapX
          : offsetX + lv * gapX;
      const y =
        direction === "TB"
          ? offsetY + lv * gapY
          : offsetY + centered * gapY;

      shapeInputs.push({
        id: node.id,
        type: node.type ?? "rectangle",
        x,
        y,
        width: node.width,
        height: node.height,
        label: node.label,
        backgroundColor: node.backgroundColor ?? "#e7f5ff",
        strokeColor: node.strokeColor ?? "#1971c2",
      });
    });
  }

  for (const edge of edges) {
    shapeInputs.push({
      type: "arrow",
      fromId: edge.from,
      toId: edge.to,
      label: edge.label,
      strokeColor: edge.strokeColor ?? "#343a40",
      strokeStyle: edge.strokeStyle ?? "solid",
    });
  }

  return buildElementsFromShapes(shapeInputs);
};

const formatTick = (val: number): string => {
  if (Math.abs(val) >= 1_000_000) {
    return `${(val / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (Math.abs(val) >= 1_000) {
    return `${(val / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return Number.isInteger(val) ? String(val) : val.toFixed(1);
};

/**
 * Generates an editable hand-drawn chart (bar, horizontalBar, or line) using
 * native Excalidraw rectangles, lines, ellipses, and text elements.
 */
export const buildChartElements = (
  spec: ChartSpecInput,
): ExcalidrawElement[] => {
  const elements: ExcalidrawElement[] = [];
  const ox = spec.offsetX ?? 80;
  const oy = spec.offsetY ?? 80;
  const chartW = spec.width ?? Math.max(560, spec.labels.length * 95);
  const chartH = spec.height ?? (spec.chartType === "horizontalBar" ? Math.max(320, spec.labels.length * 64) : 360);

  const allValues = spec.series.flatMap((s) => s.values);
  const rawMax = Math.max(1, ...allValues, 0);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const maxVal = Math.ceil(rawMax / magnitude) * magnitude;

  const padLeft = spec.chartType === "horizontalBar" ? 150 : 85;
  const padTop = spec.title ? 65 : 25;
  const padBottom = spec.xLabel ? 80 : 55;
  const padRight = 40;

  const plotX = ox + padLeft;
  const plotY = oy + padTop;
  const plotW = chartW;
  const plotH = chartH;

  // Title
  if (spec.title) {
    const titleBox = estimateTextBox(spec.title, 24);
    elements.push(
      makeTextElement({
        x: plotX + (plotW - titleBox.width) / 2,
        y: oy,
        text: spec.title,
        fontSize: 24,
        strokeColor: "#1e1e1e",
        textAlign: "center",
      }),
    );
  }

  // Axes (Y axis + X axis)
  elements.push(
    createLineOrArrow({
      type: "line",
      x: plotX,
      y: plotY,
      points: [
        [0, 0],
        [0, plotH],
      ],
      strokeColor: "#1e1e1e",
      strokeWidth: 2,
    }),
    createLineOrArrow({
      type: "line",
      x: plotX,
      y: plotY + plotH,
      points: [
        [0, 0],
        [plotW, 0],
      ],
      strokeColor: "#1e1e1e",
      strokeWidth: 2,
    }),
  );

  const tickCount = 4;

  if (spec.chartType === "horizontalBar") {
    // Vertical gridlines & X-axis numeric ticks
    for (let i = 0; i <= tickCount; i++) {
      const val = (maxVal / tickCount) * i;
      const gx = plotX + (plotW * i) / tickCount;
      if (i > 0) {
        elements.push(
          createLineOrArrow({
            type: "line",
            x: gx,
            y: plotY,
            points: [
              [0, 0],
              [0, plotH],
            ],
            strokeColor: "#ced4da",
            strokeWidth: 1,
            strokeStyle: "dashed",
            roughness: 0,
          }),
        );
      }
      const tickLabel = formatTick(val);
      const tb = estimateTextBox(tickLabel, 14);
      elements.push(
        makeTextElement({
          x: gx - tb.width / 2,
          y: plotY + plotH + 10,
          text: tickLabel,
          fontSize: 14,
          strokeColor: "#495057",
        }),
      );
    }

    const rowSlot = plotH / Math.max(1, spec.labels.length);
    const seriesCount = Math.max(1, spec.series.length);
    const barThickness = Math.max(
      14,
      Math.min(36, (rowSlot * 0.72) / seriesCount),
    );

    spec.labels.forEach((label, rowIdx) => {
      const rowCenterY = plotY + rowSlot * (rowIdx + 0.5);
      const lb = estimateTextBox(label, 15);
      elements.push(
        makeTextElement({
          x: Math.max(ox, plotX - lb.width - 14),
          y: rowCenterY - lb.height / 2,
          text: label,
          fontSize: 15,
          strokeColor: "#1e1e1e",
          textAlign: "right",
        }),
      );

      const groupHeight = barThickness * seriesCount;
      spec.series.forEach((s, sIdx) => {
        const value = Math.max(0, s.values[rowIdx] ?? 0);
        const barW = Math.max(4, (value / maxVal) * plotW);
        const barY = rowCenterY - groupHeight / 2 + sIdx * barThickness;
        const color = s.color || PALETTE[sIdx % PALETTE.length];

        elements.push(
          makeBase("rectangle", {
            x: plotX,
            y: barY,
            width: barW,
            height: barThickness - 2,
            strokeColor: color,
            backgroundColor: color,
            fillStyle: "hachure",
            strokeWidth: 2,
            roundness: { type: 3 },
          }),
          makeTextElement({
            x: plotX + barW + 8,
            y: barY + Math.max(0, (barThickness - 16) / 2),
            text: formatTick(value),
            fontSize: 13,
            strokeColor: "#343a40",
          }),
        );
      });
    });
  } else {
    // Horizontal gridlines & Y-axis numeric ticks
    for (let i = 0; i <= tickCount; i++) {
      const val = (maxVal / tickCount) * i;
      const gy = plotY + plotH - (plotH * i) / tickCount;
      if (i > 0) {
        elements.push(
          createLineOrArrow({
            type: "line",
            x: plotX,
            y: gy,
            points: [
              [0, 0],
              [plotW, 0],
            ],
            strokeColor: "#ced4da",
            strokeWidth: 1,
            strokeStyle: "dashed",
            roughness: 0,
          }),
        );
      }
      const tickLabel = formatTick(val);
      const tb = estimateTextBox(tickLabel, 14);
      elements.push(
        makeTextElement({
          x: plotX - tb.width - 12,
          y: gy - tb.height / 2,
          text: tickLabel,
          fontSize: 14,
          strokeColor: "#495057",
        }),
      );
    }

    const colSlot = plotW / Math.max(1, spec.labels.length);

    // X-axis category labels
    spec.labels.forEach((label, idx) => {
      const cx = plotX + colSlot * (idx + 0.5);
      const lb = estimateTextBox(label, 14);
      elements.push(
        makeTextElement({
          x: cx - lb.width / 2,
          y: plotY + plotH + 12,
          text: label,
          fontSize: 14,
          strokeColor: "#1e1e1e",
          textAlign: "center",
        }),
      );
    });

    if (spec.chartType === "bar") {
      const seriesCount = Math.max(1, spec.series.length);
      const groupW = colSlot * 0.72;
      const barW = Math.max(14, groupW / seriesCount);

      spec.labels.forEach((_label, idx) => {
        const groupStartX = plotX + colSlot * idx + (colSlot - barW * seriesCount) / 2;
        spec.series.forEach((s, sIdx) => {
          const value = Math.max(0, s.values[idx] ?? 0);
          const barH = Math.max(4, (value / maxVal) * plotH);
          const bx = groupStartX + sIdx * barW;
          const by = plotY + plotH - barH;
          const color = s.color || PALETTE[sIdx % PALETTE.length];

          elements.push(
            makeBase("rectangle", {
              x: bx,
              y: by,
              width: barW - 4,
              height: barH,
              strokeColor: color,
              backgroundColor: color,
              fillStyle: "hachure",
              strokeWidth: 2,
              roundness: { type: 3 },
            }),
          );

          const valLabel = formatTick(value);
          const vb = estimateTextBox(valLabel, 13);
          elements.push(
            makeTextElement({
              x: bx + (barW - 4 - vb.width) / 2,
              y: by - vb.height - 4,
              text: valLabel,
              fontSize: 13,
              strokeColor: "#343a40",
            }),
          );
        });
      });
    } else {
      // Line chart
      spec.series.forEach((s, sIdx) => {
        const color = s.color || PALETTE[sIdx % PALETTE.length];
        const coords = spec.labels.map((_label, idx) => {
          const value = Math.max(0, s.values[idx] ?? 0);
          const px = plotX + colSlot * (idx + 0.5);
          const py = plotY + plotH - (value / maxVal) * plotH;
          return { px, py, value };
        });

        if (coords.length >= 2) {
          const origin = coords[0];
          const relPoints: [number, number][] = coords.map((c) => [
            c.px - origin.px,
            c.py - origin.py,
          ]);
          elements.push(
            createLineOrArrow({
              type: "line",
              x: origin.px,
              y: origin.py,
              points: relPoints,
              strokeColor: color,
              strokeWidth: 3,
            }),
          );
        }

        for (const pt of coords) {
          elements.push(
            makeBase("ellipse", {
              x: pt.px - 6,
              y: pt.py - 6,
              width: 12,
              height: 12,
              strokeColor: color,
              backgroundColor: color,
              fillStyle: "solid",
              strokeWidth: 2,
            }),
          );
          if (spec.series.length === 1) {
            const valLabel = formatTick(pt.value);
            const vb = estimateTextBox(valLabel, 13);
            elements.push(
              makeTextElement({
                x: pt.px - vb.width / 2,
                y: pt.py - vb.height - 10,
                text: valLabel,
                fontSize: 13,
                strokeColor: color,
              }),
            );
          }
        }
      });
    }
  }

  // Axis labels
  if (spec.xLabel) {
    const xb = estimateTextBox(spec.xLabel, 15);
    elements.push(
      makeTextElement({
        x: plotX + (plotW - xb.width) / 2,
        y: plotY + plotH + 44,
        text: spec.xLabel,
        fontSize: 15,
        strokeColor: "#495057",
      }),
    );
  }
  if (spec.yLabel) {
    elements.push(
      makeTextElement({
        x: ox,
        y: plotY - 26,
        text: spec.yLabel,
        fontSize: 14,
        strokeColor: "#495057",
      }),
    );
  }

  // Legend (when multiple series or named series)
  if (spec.series.length > 1) {
    let lx = plotX;
    const ly = plotY + plotH + padBottom + 8;
    spec.series.forEach((s, sIdx) => {
      const color = s.color || PALETTE[sIdx % PALETTE.length];
      elements.push(
        makeBase("rectangle", {
          x: lx,
          y: ly + 2,
          width: 16,
          height: 16,
          strokeColor: color,
          backgroundColor: color,
          fillStyle: "solid",
          strokeWidth: 2,
        }),
      );
      const lb = estimateTextBox(s.name, 14);
      elements.push(
        makeTextElement({
          x: lx + 22,
          y: ly,
          text: s.name,
          fontSize: 14,
          strokeColor: "#1e1e1e",
        }),
      );
      lx += 36 + lb.width + 16;
    });
  }

  return elements;
};
