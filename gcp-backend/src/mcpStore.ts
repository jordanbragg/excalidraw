import fs from "node:fs/promises";
import path from "node:path";

import { Storage } from "@google-cloud/storage";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { nanoid } from "nanoid";

import type { ExcalidrawElement } from "./excalidrawElements.js";

import { config } from "./config.js";

const INLINE_JSON_LIMIT_BYTES = 700_000;
const SCENE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

const assertValidSceneId = (sceneId: string): string => {
  if (!SCENE_ID_PATTERN.test(sceneId)) {
    throw new Error(
      "Invalid sceneId: must contain only letters, numbers, hyphens, or underscores.",
    );
  }
  return sceneId;
};

export type SceneSummary = {
  id: string;
  name: string;
  folder: string;
  updatedAt: number;
  createdAt: number;
  elementCount: number;
  url: string | null;
};

export type StoredSceneRecord = {
  summary: SceneSummary;
  elements: ExcalidrawElement[];
  appState: Record<string, any>;
  fileIds: string[];
};

type FirestoreSceneDoc = {
  name: string;
  folder?: string;
  updatedAt: number;
  createdAt: number;
  elementCount?: number;
  storageMode?: "inline" | "storage";
  sceneJson?: string;
  storagePath?: string;
  fileIds?: string[];
};

const ensureAdminApp = () => {
  if (getApps().length === 0) {
    initializeApp({
      projectId: config.gcpProject || undefined,
    });
  }
};

let cachedOwnerUid: string | null = config.mcpOwnerUid || null;

const resolveOwnerUid = async (): Promise<string> => {
  if (cachedOwnerUid) {
    return cachedOwnerUid;
  }
  if (!config.gcpProject) {
    return "local-owner";
  }
  const email = config.allowedEmails[0];
  if (!email) {
    throw new Error(
      "Set MCP_OWNER_UID or ALLOWED_EMAILS so the MCP server knows which user workspace to access.",
    );
  }
  ensureAdminApp();
  const userRecord = await getAuth().getUserByEmail(email);
  cachedOwnerUid = userRecord.uid;
  return cachedOwnerUid;
};

const buildSceneUrl = (id: string): string | null =>
  config.appUrl ? `${config.appUrl}/#scene=${id}` : null;

const serializeExcalidrawScene = (
  elements: ExcalidrawElement[],
  appState: Record<string, any> = {},
): string =>
  JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: config.appUrl || "excalidraw-mcp",
    elements,
    appState: {
      gridSize: null,
      viewBackgroundColor: "#ffffff",
      ...appState,
    },
    files: {},
  });

const gcsStorage = config.gcsBucket ? new Storage() : null;
const gcsBucket =
  gcsStorage && config.gcsBucket ? gcsStorage.bucket(config.gcsBucket) : null;

const useFirestore = (): boolean => Boolean(config.gcpProject);

// --- Local disk fallback (for local development / smoke tests without GCP) ---

const localScenePath = (id: string) =>
  path.join(config.localWorkspaceDir, `${id}.json`);

const listLocalScenes = async (): Promise<SceneSummary[]> => {
  try {
    await fs.mkdir(config.localWorkspaceDir, { recursive: true });
    const entries = await fs.readdir(config.localWorkspaceDir);
    const items: SceneSummary[] = [];
    for (const file of entries) {
      if (!file.endsWith(".json")) {
        continue;
      }
      const raw = await fs.readFile(
        path.join(config.localWorkspaceDir, file),
        "utf8",
      );
      const doc = JSON.parse(raw) as FirestoreSceneDoc & { id: string };
      items.push({
        id: doc.id,
        name: doc.name || "Untitled",
        folder: doc.folder || "",
        updatedAt: doc.updatedAt || 0,
        createdAt: doc.createdAt || 0,
        elementCount: doc.elementCount ?? 0,
        url: buildSceneUrl(doc.id),
      });
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
};

// --- Public Workspace Store API ---

export const listDrawings = async (opts?: {
  folder?: string;
  search?: string;
  limit?: number;
}): Promise<SceneSummary[]> => {
  let items: SceneSummary[];

  if (!useFirestore()) {
    items = await listLocalScenes();
  } else {
    ensureAdminApp();
    const uid = await resolveOwnerUid();
    const db = getFirestore();
    const snap = await db
      .collection("users")
      .doc(uid)
      .collection("scenes")
      .orderBy("updatedAt", "desc")
      .get();

    items = snap.docs.map((docSnap) => {
      const data = docSnap.data() as FirestoreSceneDoc;
      return {
        id: docSnap.id,
        name: data.name || "Untitled",
        folder: data.folder || "",
        updatedAt: data.updatedAt || 0,
        createdAt: data.createdAt || data.updatedAt || 0,
        elementCount: data.elementCount ?? 0,
        url: buildSceneUrl(docSnap.id),
      };
    });
  }

  if (opts?.folder !== undefined) {
    const targetFolder = opts.folder.trim().toLowerCase();
    items = items.filter((s) => s.folder.toLowerCase() === targetFolder);
  }
  if (opts?.search) {
    const q = opts.search.trim().toLowerCase();
    items = items.filter(
      (s) =>
        s.name.toLowerCase().includes(q) || s.folder.toLowerCase().includes(q),
    );
  }
  if (opts?.limit && opts.limit > 0) {
    items = items.slice(0, opts.limit);
  }
  return items;
};

export const getDrawing = async (
  sceneId: string,
): Promise<StoredSceneRecord | null> => {
  assertValidSceneId(sceneId);
  let data: FirestoreSceneDoc;

  if (!useFirestore()) {
    try {
      const raw = await fs.readFile(localScenePath(sceneId), "utf8");
      data = JSON.parse(raw) as FirestoreSceneDoc;
    } catch (err: any) {
      if (err?.code === "ENOENT") {
        return null;
      }
      throw err;
    }
  } else {
    ensureAdminApp();
    const uid = await resolveOwnerUid();
    const db = getFirestore();
    const snap = await db
      .collection("users")
      .doc(uid)
      .collection("scenes")
      .doc(sceneId)
      .get();

    if (!snap.exists) {
      return null;
    }
    data = snap.data() as FirestoreSceneDoc;
  }

  let rawJson = data.sceneJson || "";
  if (data.storageMode === "storage" && data.storagePath && gcsBucket) {
    const [bytes] = await gcsBucket.file(data.storagePath).download();
    rawJson = bytes.toString("utf8");
  }

  const parsed = rawJson ? JSON.parse(rawJson) : {};
  const elements = Array.isArray(parsed.elements) ? parsed.elements : [];

  return {
    summary: {
      id: sceneId,
      name: data.name || "Untitled",
      folder: data.folder || "",
      updatedAt: data.updatedAt || 0,
      createdAt: data.createdAt || data.updatedAt || 0,
      elementCount: data.elementCount ?? elements.length,
      url: buildSceneUrl(sceneId),
    },
    elements,
    appState: parsed.appState || {},
    fileIds: Array.isArray(data.fileIds) ? data.fileIds : [],
  };
};

export const saveDrawing = async ({
  sceneId,
  name,
  folder = "",
  elements,
  appState = {},
  fileIds = [],
  isNew = false,
}: {
  sceneId?: string;
  name: string;
  folder?: string;
  elements: ExcalidrawElement[];
  appState?: Record<string, any>;
  fileIds?: string[];
  isNew?: boolean;
}): Promise<SceneSummary> => {
  const id = sceneId ? assertValidSceneId(sceneId) : nanoid(12);
  const now = Date.now();
  const activeElements = elements.filter((el) => !el.isDeleted);
  const serializedJson = serializeExcalidrawScene(activeElements, appState);
  const byteLength = Buffer.byteLength(serializedJson, "utf8");

  if (!useFirestore()) {
    await fs.mkdir(config.localWorkspaceDir, { recursive: true });
    let createdAt = now;
    if (!isNew) {
      try {
        const existing = JSON.parse(
          await fs.readFile(localScenePath(id), "utf8"),
        ) as FirestoreSceneDoc;
        if (existing.createdAt) {
          createdAt = existing.createdAt;
        }
      } catch {
        // new file
      }
    }
    const docData: FirestoreSceneDoc & { id: string } = {
      id,
      name: name.trim() || "Untitled",
      folder: folder.trim(),
      updatedAt: now,
      createdAt,
      elementCount: activeElements.length,
      storageMode: "inline",
      sceneJson: serializedJson,
      fileIds,
    };
    await fs.writeFile(localScenePath(id), JSON.stringify(docData), "utf8");
    return {
      id,
      name: docData.name,
      folder: docData.folder || "",
      updatedAt: now,
      createdAt,
      elementCount: activeElements.length,
      url: buildSceneUrl(id),
    };
  }

  ensureAdminApp();
  const uid = await resolveOwnerUid();
  const db = getFirestore();
  const docRef = db.collection("users").doc(uid).collection("scenes").doc(id);

  let docData: FirestoreSceneDoc;
  if (byteLength <= INLINE_JSON_LIMIT_BYTES || !gcsBucket) {
    docData = {
      name: name.trim() || "Untitled",
      folder: folder.trim(),
      updatedAt: now,
      createdAt: now,
      elementCount: activeElements.length,
      storageMode: "inline",
      sceneJson: serializedJson,
      fileIds,
    };
  } else {
    const storagePath = `files/users/${uid}/scenes/${id}/scene.excalidraw`;
    await gcsBucket.file(storagePath).save(Buffer.from(serializedJson, "utf8"), {
      resumable: false,
      contentType: "application/json",
    });
    docData = {
      name: name.trim() || "Untitled",
      folder: folder.trim(),
      updatedAt: now,
      createdAt: now,
      elementCount: activeElements.length,
      storageMode: "storage",
      storagePath,
      fileIds,
    };
  }

  if (isNew) {
    await docRef.set(docData);
  } else {
    const { createdAt: _ignored, ...updateFields } = docData;
    await docRef.set(updateFields, { merge: true });
  }

  return {
    id,
    name: docData.name,
    folder: docData.folder || "",
    updatedAt: now,
    createdAt: now,
    elementCount: activeElements.length,
    url: buildSceneUrl(id),
  };
};

export const deleteDrawing = async (sceneId: string): Promise<boolean> => {
  assertValidSceneId(sceneId);
  if (!useFirestore()) {
    try {
      await fs.unlink(localScenePath(sceneId));
      return true;
    } catch (err: any) {
      if (err?.code === "ENOENT") {
        return false;
      }
      throw err;
    }
  }

  ensureAdminApp();
  const uid = await resolveOwnerUid();
  const db = getFirestore();
  const docRef = db
    .collection("users")
    .doc(uid)
    .collection("scenes")
    .doc(sceneId);
  const snap = await docRef.get();
  if (!snap.exists) {
    return false;
  }

  const data = snap.data() as FirestoreSceneDoc;
  if (data.storageMode === "storage" && data.storagePath && gcsBucket) {
    await gcsBucket.file(data.storagePath).delete({ ignoreNotFound: true });
  }
  await docRef.delete();
  return true;
};
