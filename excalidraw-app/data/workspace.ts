import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { isInitializedImageElement } from "@excalidraw/element";
import { nanoid } from "nanoid";

import type {
  ExcalidrawElement,
  FileId,
} from "@excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  LibraryItems,
} from "@excalidraw/excalidraw/types";

import { atom } from "../app-jotai";

import { getFirebaseContext, isFirebaseConfigured } from "./firebase";

export { isFirebaseConfigured };

const INLINE_JSON_LIMIT_BYTES = 700_000; // stay well below Firestore's 1 MiB document limit

export const isSelfHostedApp = (): boolean =>
  import.meta.env.VITE_APP_SELF_HOSTED === "true";

export type WorkspaceUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
};

export type WorkspaceSceneSummary = {
  id: string;
  name: string;
  folder: string;
  updatedAt: number;
  createdAt: number;
  elementCount: number;
};

export type ActiveWorkspaceScene = {
  id: string;
  name: string;
  folder: string;
};

export type WorkspaceSaveStatus = "idle" | "saving" | "saved" | "error";

type StoredSceneDoc = {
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

export const workspaceUserAtom = atom<WorkspaceUser | null>(null);
export const workspaceAuthReadyAtom = atom<boolean>(false);
export const activeWorkspaceSceneAtom = atom<ActiveWorkspaceScene | null>(null);
export const workspaceSaveStatusAtom = atom<WorkspaceSaveStatus>("idle");
export const workspaceErrorAtom = atom<string | null>(null);

// Tracks image fileIds already uploaded for the active user session to avoid re-uploading
const uploadedUserFiles = new Map<string, Set<string>>();

const getUploadedSet = (uid: string): Set<string> => {
  let set = uploadedUserFiles.get(uid);
  if (!set) {
    set = new Set();
    uploadedUserFiles.set(uid, set);
  }
  return set;
};

export const isWorkspaceAvailable = (): boolean =>
  isSelfHostedApp() && isFirebaseConfigured();

export const subscribeToWorkspaceAuth = (
  onChange: (user: WorkspaceUser | null) => void,
): (() => void) => {
  if (!isWorkspaceAvailable()) {
    onChange(null);
    return () => {};
  }

  let unsubscribed = false;
  let firebaseUnsub: (() => void) | null = null;

  getFirebaseContext()
    .then(({ sdk, app }) => {
      if (unsubscribed) {
        return;
      }
      const auth = sdk.getAuth(app);
      firebaseUnsub = sdk.onAuthStateChanged(auth, (fbUser) => {
        if (!fbUser) {
          onChange(null);
          return;
        }
        onChange({
          uid: fbUser.uid,
          email: fbUser.email,
          displayName: fbUser.displayName,
          photoURL: fbUser.photoURL,
        });
      });
    })
    .catch((error) => {
      console.warn("Workspace auth initialization failed:", error);
      onChange(null);
    });

  return () => {
    unsubscribed = true;
    firebaseUnsub?.();
  };
};

export const signInWithGoogle = async (): Promise<WorkspaceUser> => {
  const { sdk, app } = await getFirebaseContext();
  const auth = sdk.getAuth(app);
  const provider = new sdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const result = await sdk.signInWithPopup(auth, provider);
  return {
    uid: result.user.uid,
    email: result.user.email,
    displayName: result.user.displayName,
    photoURL: result.user.photoURL,
  };
};

export const signOutWorkspace = async (): Promise<void> => {
  const { sdk, app } = await getFirebaseContext();
  const auth = sdk.getAuth(app);
  await sdk.signOut(auth);
};

export const getWorkspaceIdToken = async (): Promise<string | null> => {
  if (!isFirebaseConfigured()) {
    return null;
  }
  try {
    const { sdk, app } = await getFirebaseContext();
    const auth = sdk.getAuth(app);
    if (!auth.currentUser) {
      return null;
    }
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
};

export const listWorkspaceScenes = async (
  uid: string,
): Promise<WorkspaceSceneSummary[]> => {
  const { sdk, app } = await getFirebaseContext();
  const db = sdk.getFirestore(app);
  const scenesRef = sdk.collection(db, "users", uid, "scenes");
  const snapshot = await sdk.getDocs(
    sdk.query(scenesRef, sdk.orderBy("updatedAt", "desc")),
  );

  return snapshot.docs.map((docSnap) => {
    const data = docSnap.data() as StoredSceneDoc;
    return {
      id: docSnap.id,
      name: data.name || "Untitled",
      folder: data.folder || "",
      updatedAt: data.updatedAt || 0,
      createdAt: data.createdAt || data.updatedAt || 0,
      elementCount: data.elementCount ?? 0,
    };
  });
};

export const saveWorkspaceScene = async ({
  uid,
  sceneId,
  name,
  folder,
  elements,
  appState,
  files,
  isNew = false,
}: {
  uid: string;
  sceneId?: string;
  name: string;
  folder: string;
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState>;
  files: BinaryFiles;
  isNew?: boolean;
}): Promise<WorkspaceSceneSummary> => {
  const { sdk, app } = await getFirebaseContext();
  const db = sdk.getFirestore(app);
  const storage = sdk.getStorage(app);

  const id = sceneId || nanoid(12);
  const now = Date.now();
  const activeElements = elements.filter((el) => !el.isDeleted);

  // Collect and upload any referenced embedded image files
  const referencedFileIds = new Set<FileId>();
  for (const el of activeElements) {
    if (isInitializedImageElement(el) && files[el.fileId]) {
      referencedFileIds.add(el.fileId);
    }
  }

  const uploaded = getUploadedSet(uid);
  const encoder = new TextEncoder();

  await Promise.all(
    Array.from(referencedFileIds).map(async (fileId) => {
      if (uploaded.has(fileId)) {
        return;
      }
      const fileData = files[fileId];
      if (!fileData) {
        return;
      }
      const payload = encoder.encode(JSON.stringify(fileData));
      const fileRef = sdk.ref(storage, `files/users/${uid}/files/${fileId}`);
      await sdk.uploadBytes(fileRef, payload, {
        contentType: "application/json",
        cacheControl: "private, max-age=31536000",
      });
      uploaded.add(fileId);
    }),
  );

  const serializedJson = serializeAsJSON(
    activeElements,
    appState,
    {},
    "database",
  );
  const encodedBytes = encoder.encode(serializedJson);

  const docRef = sdk.doc(db, "users", uid, "scenes", id);
  let docData: StoredSceneDoc;

  if (encodedBytes.byteLength <= INLINE_JSON_LIMIT_BYTES) {
    docData = {
      name: name.trim() || "Untitled",
      folder: folder.trim(),
      updatedAt: now,
      createdAt: now,
      elementCount: activeElements.length,
      storageMode: "inline",
      sceneJson: serializedJson,
      fileIds: Array.from(referencedFileIds),
    };
  } else {
    const storagePath = `files/users/${uid}/scenes/${id}/scene.excalidraw`;
    const sceneRef = sdk.ref(storage, storagePath);
    await sdk.uploadBytes(sceneRef, encodedBytes, {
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
      fileIds: Array.from(referencedFileIds),
    };
  }

  if (isNew) {
    await sdk.setDoc(docRef, docData);
  } else {
    const { createdAt: _ignored, ...updateFields } = docData;
    await sdk.setDoc(docRef, updateFields, { merge: true });
  }

  return {
    id,
    name: docData.name,
    folder: docData.folder || "",
    updatedAt: now,
    createdAt: now,
    elementCount: activeElements.length,
  };
};

export const loadWorkspaceScene = async ({
  uid,
  sceneId,
}: {
  uid: string;
  sceneId: string;
}): Promise<{
  summary: WorkspaceSceneSummary;
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState>;
  files: BinaryFileData[];
} | null> => {
  const { sdk, app } = await getFirebaseContext();
  const db = sdk.getFirestore(app);
  const storage = sdk.getStorage(app);

  const docSnap = await sdk.getDoc(sdk.doc(db, "users", uid, "scenes", sceneId));
  if (!docSnap.exists()) {
    return null;
  }

  const data = docSnap.data() as StoredSceneDoc;
  const decoder = new TextDecoder("utf-8");

  let rawJson = data.sceneJson || "";
  if (data.storageMode === "storage" && data.storagePath) {
    const bytes = await sdk.getBytes(sdk.ref(storage, data.storagePath));
    rawJson = decoder.decode(bytes);
  }

  const parsed = rawJson ? JSON.parse(rawJson) : {};
  const fileIds = Array.isArray(data.fileIds) ? data.fileIds : [];
  const uploaded = getUploadedSet(uid);

  const loadedFiles: BinaryFileData[] = [];
  await Promise.all(
    fileIds.map(async (fileId) => {
      try {
        const bytes = await sdk.getBytes(
          sdk.ref(storage, `files/users/${uid}/files/${fileId}`),
        );
        const fileData = JSON.parse(decoder.decode(bytes)) as BinaryFileData;
        loadedFiles.push(fileData);
        uploaded.add(fileId);
      } catch (error) {
        console.warn(`Failed to load workspace image ${fileId}:`, error);
      }
    }),
  );

  return {
    summary: {
      id: docSnap.id,
      name: data.name || "Untitled",
      folder: data.folder || "",
      updatedAt: data.updatedAt || 0,
      createdAt: data.createdAt || data.updatedAt || 0,
      elementCount: data.elementCount ?? 0,
    },
    elements: Array.isArray(parsed.elements) ? parsed.elements : [],
    appState: parsed.appState || {},
    files: loadedFiles,
  };
};

export const updateWorkspaceSceneMetadata = async ({
  uid,
  sceneId,
  name,
  folder,
}: {
  uid: string;
  sceneId: string;
  name?: string;
  folder?: string;
}): Promise<void> => {
  const { sdk, app } = await getFirebaseContext();
  const db = sdk.getFirestore(app);
  const patch: Record<string, unknown> = { updatedAt: Date.now() };
  if (name !== undefined) {
    patch.name = name.trim() || "Untitled";
  }
  if (folder !== undefined) {
    patch.folder = folder.trim();
  }
  await sdk.updateDoc(sdk.doc(db, "users", uid, "scenes", sceneId), patch);
};

export const deleteWorkspaceScene = async ({
  uid,
  sceneId,
}: {
  uid: string;
  sceneId: string;
}): Promise<void> => {
  const { sdk, app } = await getFirebaseContext();
  const db = sdk.getFirestore(app);
  const storage = sdk.getStorage(app);

  const docRef = sdk.doc(db, "users", uid, "scenes", sceneId);
  const docSnap = await sdk.getDoc(docRef);
  if (docSnap.exists()) {
    const data = docSnap.data() as StoredSceneDoc;
    if (data.storageMode === "storage" && data.storagePath) {
      await sdk
        .deleteObject(sdk.ref(storage, data.storagePath))
        .catch(() => {});
    }
  }
  await sdk.deleteDoc(docRef);
};

export const saveWorkspaceLibrary = async (
  uid: string,
  libraryItems: LibraryItems,
): Promise<void> => {
  const { sdk, app } = await getFirebaseContext();
  const db = sdk.getFirestore(app);
  await sdk.setDoc(
    sdk.doc(db, "users", uid, "meta", "library"),
    {
      libraryItemsJson: JSON.stringify(libraryItems),
      updatedAt: Date.now(),
    },
    { merge: true },
  );
};

export const loadWorkspaceLibrary = async (
  uid: string,
): Promise<LibraryItems | null> => {
  const { sdk, app } = await getFirebaseContext();
  const db = sdk.getFirestore(app);
  const snap = await sdk.getDoc(sdk.doc(db, "users", uid, "meta", "library"));
  if (!snap.exists()) {
    return null;
  }
  const raw = snap.data()?.libraryItemsJson;
  if (typeof raw !== "string") {
    return null;
  }
  return JSON.parse(raw) as LibraryItems;
};
