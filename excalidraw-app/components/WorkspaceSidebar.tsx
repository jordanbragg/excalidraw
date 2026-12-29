import { useCallback, useEffect, useMemo, useState } from "react";
import { CaptureUpdateAction, useExcalidrawAPI } from "@excalidraw/excalidraw";
import {
  PlusIcon,
  TrashIcon,
  checkIcon,
  loginIcon,
  save,
} from "@excalidraw/excalidraw/components/icons";
import { restoreAppState, restoreElements } from "@excalidraw/excalidraw/data/restore";

import { useAtom } from "../app-jotai";
import { LibraryIndexedDBAdapter } from "../data/LocalData";
import {
  activeWorkspaceSceneAtom,
  deleteWorkspaceScene,
  isFirebaseConfigured,
  listWorkspaceScenes,
  loadWorkspaceLibrary,
  loadWorkspaceScene,
  saveWorkspaceLibrary,
  saveWorkspaceScene,
  signInWithGoogle,
  signOutWorkspace,
  updateWorkspaceSceneMetadata,
  workspaceAuthReadyAtom,
  workspaceErrorAtom,
  workspaceSaveStatusAtom,
  workspaceUserAtom,
} from "../data/workspace";

import type { WorkspaceSceneSummary } from "../data/workspace";

const formatTimestamp = (ts: number): string => {
  if (!ts) {
    return "";
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ts));
};

export const WorkspaceSidebar = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const [user] = useAtom(workspaceUserAtom);
  const [authReady] = useAtom(workspaceAuthReadyAtom);
  const [activeScene, setActiveScene] = useAtom(activeWorkspaceSceneAtom);
  const [saveStatus, setSaveStatus] = useAtom(workspaceSaveStatusAtom);
  const [error, setError] = useAtom(workspaceErrorAtom);

  const [scenes, setScenes] = useState<WorkspaceSceneSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busySceneId, setBusySceneId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFolder, setSelectedFolder] = useState<string>("__all__");

  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editFolder, setEditFolder] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [librarySyncMsg, setLibrarySyncMsg] = useState<string | null>(null);

  const refreshScenes = useCallback(async () => {
    if (!user) {
      setScenes([]);
      return;
    }
    setLoadingList(true);
    setError(null);
    try {
      const list = await listWorkspaceScenes(user.uid);
      setScenes(list);
    } catch (err: any) {
      setError(err?.message || "Failed to load drawings");
    } finally {
      setLoadingList(false);
    }
  }, [user, setError]);

  useEffect(() => {
    void refreshScenes();
  }, [refreshScenes]);

  // Pull cloud library on sign-in
  useEffect(() => {
    if (!user || !excalidrawAPI) {
      return;
    }
    loadWorkspaceLibrary(user.uid)
      .then((items) => {
        if (items && items.length > 0) {
          excalidrawAPI.updateLibrary({
            libraryItems: items,
            merge: true,
          });
        }
      })
      .catch((err) => {
        console.warn("Failed to pull cloud library:", err);
      });
  }, [user, excalidrawAPI]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const s of scenes) {
      if (s.folder) {
        set.add(s.folder);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [scenes]);

  const filteredScenes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scenes.filter((s) => {
      if (selectedFolder === "__unfiled__" && s.folder) {
        return false;
      }
      if (
        selectedFolder !== "__all__" &&
        selectedFolder !== "__unfiled__" &&
        s.folder !== selectedFolder
      ) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        s.name.toLowerCase().includes(q) || s.folder.toLowerCase().includes(q)
      );
    });
  }, [scenes, selectedFolder, searchQuery]);

  const handleSignIn = async () => {
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      setError(err?.message || "Google sign-in failed");
    }
  };

  const handleSignOut = async () => {
    setError(null);
    try {
      await signOutWorkspace();
      setActiveScene(null);
      setScenes([]);
      setSaveStatus("idle");
    } catch (err: any) {
      setError(err?.message || "Sign-out failed");
    }
  };

  const handleSaveCurrent = async (asNew = false) => {
    if (!user || !excalidrawAPI) {
      return;
    }
    setSaveStatus("saving");
    setError(null);
    try {
      const targetFolder =
        !asNew && activeScene
          ? activeScene.folder
          : selectedFolder !== "__all__" && selectedFolder !== "__unfiled__"
          ? selectedFolder
          : "";
      const targetName =
        !asNew && activeScene
          ? activeScene.name
          : excalidrawAPI.getName() || "Untitled";

      const saved = await saveWorkspaceScene({
        uid: user.uid,
        sceneId: asNew ? undefined : activeScene?.id,
        name: targetName,
        folder: targetFolder,
        elements: excalidrawAPI.getSceneElements(),
        appState: excalidrawAPI.getAppState(),
        files: excalidrawAPI.getFiles(),
        isNew: asNew || !activeScene,
      });

      setActiveScene({
        id: saved.id,
        name: saved.name,
        folder: saved.folder,
      });
      window.history.replaceState(null, "", `#scene=${saved.id}`);
      setSaveStatus("saved");
      await refreshScenes();
    } catch (err: any) {
      setSaveStatus("error");
      setError(err?.message || "Failed to save drawing");
    }
  };

  const handleNewDrawing = async () => {
    if (!user || !excalidrawAPI) {
      return;
    }
    setError(null);
    setSaveStatus("saving");
    try {
      const folder =
        selectedFolder !== "__all__" && selectedFolder !== "__unfiled__"
          ? selectedFolder
          : "";
      const name = `Drawing ${new Date().toLocaleDateString()}`;
      excalidrawAPI.resetScene();
      excalidrawAPI.updateScene({
        appState: { name },
        captureUpdate: CaptureUpdateAction.NEVER,
      });

      const saved = await saveWorkspaceScene({
        uid: user.uid,
        name,
        folder,
        elements: [],
        appState: { ...excalidrawAPI.getAppState(), name },
        files: {},
        isNew: true,
      });
      setActiveScene({
        id: saved.id,
        name: saved.name,
        folder: saved.folder,
      });
      window.history.replaceState(null, "", `#scene=${saved.id}`);
      setSaveStatus("saved");
      await refreshScenes();
    } catch (err: any) {
      setSaveStatus("error");
      setError(err?.message || "Failed to create drawing");
    }
  };

  const handleOpenScene = async (scene: WorkspaceSceneSummary) => {
    if (!user || !excalidrawAPI) {
      return;
    }
    setBusySceneId(scene.id);
    setError(null);
    try {
      const loaded = await loadWorkspaceScene({
        uid: user.uid,
        sceneId: scene.id,
      });
      if (!loaded) {
        setError("Drawing was not found.");
        return;
      }

      if (loaded.files.length > 0) {
        excalidrawAPI.addFiles(loaded.files);
      }

      const restoredElements = restoreElements(loaded.elements, null, {
        refreshDimensions: true,
      });
      const currentAppState = excalidrawAPI.getAppState();
      excalidrawAPI.updateScene({
        elements: restoredElements,
        appState: restoreAppState(
          { ...loaded.appState, name: loaded.summary.name },
          currentAppState,
        ),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      if (restoredElements.length > 0) {
        excalidrawAPI.setViewport({
          target: restoredElements,
          fit: "scale-down",
        });
      }

      setActiveScene({
        id: loaded.summary.id,
        name: loaded.summary.name,
        folder: loaded.summary.folder,
      });
      window.history.replaceState(null, "", `#scene=${loaded.summary.id}`);
      setSaveStatus("saved");
    } catch (err: any) {
      setError(err?.message || "Failed to open drawing");
    } finally {
      setBusySceneId(null);
    }
  };

  const startEditing = (scene: WorkspaceSceneSummary) => {
    setEditingSceneId(scene.id);
    setEditName(scene.name);
    setEditFolder(scene.folder);
    setConfirmDeleteId(null);
  };

  const commitEditing = async (sceneId: string) => {
    if (!user) {
      return;
    }
    setError(null);
    try {
      await updateWorkspaceSceneMetadata({
        uid: user.uid,
        sceneId,
        name: editName,
        folder: editFolder,
      });
      if (activeScene?.id === sceneId) {
        const nextName = editName.trim() || "Untitled";
        setActiveScene({
          id: sceneId,
          name: nextName,
          folder: editFolder.trim(),
        });
        excalidrawAPI?.updateScene({
          appState: { name: nextName },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
      setEditingSceneId(null);
      await refreshScenes();
    } catch (err: any) {
      setError(err?.message || "Failed to update drawing details");
    }
  };

  const handleDelete = async (sceneId: string) => {
    if (!user) {
      return;
    }
    setBusySceneId(sceneId);
    setError(null);
    try {
      await deleteWorkspaceScene({ uid: user.uid, sceneId });
      if (activeScene?.id === sceneId) {
        setActiveScene(null);
        setSaveStatus("idle");
        if (window.location.hash === `#scene=${sceneId}`) {
          window.history.replaceState(null, "", window.location.pathname);
        }
      }
      setConfirmDeleteId(null);
      await refreshScenes();
    } catch (err: any) {
      setError(err?.message || "Failed to delete drawing");
    } finally {
      setBusySceneId(null);
    }
  };

  const handleSyncLibrary = async () => {
    if (!user) {
      return;
    }
    setLibrarySyncMsg("Syncing...");
    setError(null);
    try {
      const localLib = await LibraryIndexedDBAdapter.load();
      const items = localLib?.libraryItems ?? [];
      await saveWorkspaceLibrary(user.uid, items);
      setLibrarySyncMsg(`Synced ${items.length} library items`);
      setTimeout(() => setLibrarySyncMsg(null), 3000);
    } catch (err: any) {
      setLibrarySyncMsg(null);
      setError(err?.message || "Failed to sync library");
    }
  };

  if (!isFirebaseConfigured()) {
    return (
      <div className="workspace-sidebar">
        <div className="workspace-empty">
          Configure <code>VITE_APP_FIREBASE_CONFIG</code> in{" "}
          <code>.env.production.local</code> to enable Google Sign-In and cloud
          drawings.
        </div>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div className="workspace-sidebar">
        <div className="workspace-empty">Checking sign-in status...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="workspace-sidebar">
        <div className="workspace-signin-card">
          <h3>My Cloud Workspace</h3>
          <p>
            Sign in with your Google account to save unlimited drawings, organize
            folders, sync your shape library, and unlock your Vertex AI backend.
          </p>
          <button
            type="button"
            className="workspace-btn workspace-btn--primary"
            onClick={handleSignIn}
          >
            {loginIcon}
            <span>Sign in with Google</span>
          </button>
          {error && <div className="workspace-error">{error}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="workspace-sidebar">
      <div className="workspace-header">
        <div className="workspace-user">
          {user.photoURL && (
            <img
              src={user.photoURL}
              alt=""
              className="workspace-avatar"
              referrerPolicy="no-referrer"
            />
          )}
          <div className="workspace-user-meta">
            <div className="workspace-user-name">
              {user.displayName || "Signed in"}
            </div>
            <div className="workspace-user-email">{user.email}</div>
          </div>
        </div>
        <button
          type="button"
          className="workspace-btn workspace-btn--ghost"
          onClick={handleSignOut}
        >
          Sign out
        </button>
      </div>

      <div className="workspace-actions">
        <button
          type="button"
          className="workspace-btn workspace-btn--primary"
          onClick={handleNewDrawing}
        >
          {PlusIcon}
          <span>New</span>
        </button>
        <button
          type="button"
          className="workspace-btn"
          onClick={() => handleSaveCurrent(false)}
          disabled={saveStatus === "saving"}
        >
          {save}
          <span>{activeScene ? "Save" : "Save to Cloud"}</span>
        </button>
        {activeScene && (
          <button
            type="button"
            className="workspace-btn workspace-btn--ghost"
            onClick={() => handleSaveCurrent(true)}
            title="Save a copy as a new cloud drawing"
          >
            Copy
          </button>
        )}
      </div>

      <div className="workspace-status-row">
        <span className="workspace-active-label">
          {activeScene ? (
            <>
              Active: <strong>{activeScene.name}</strong>
              {saveStatus === "saving" && " · Saving..."}
              {saveStatus === "saved" && " · Saved"}
              {saveStatus === "error" && " · Save failed"}
            </>
          ) : (
            "Unsaved local canvas"
          )}
        </span>
        <button
          type="button"
          className="workspace-link-btn"
          onClick={handleSyncLibrary}
          title="Push your local shape library to Firestore"
        >
          {librarySyncMsg || "Sync library"}
        </button>
      </div>

      {error && <div className="workspace-error">{error}</div>}

      <div className="workspace-filters">
        <input
          type="search"
          className="workspace-input"
          placeholder="Search drawings..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <select
          className="workspace-select"
          value={selectedFolder}
          onChange={(e) => setSelectedFolder(e.target.value)}
          aria-label="Filter by folder"
        >
          <option value="__all__">All folders ({scenes.length})</option>
          <option value="__unfiled__">Unfiled</option>
          {folders.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </div>

      <div className="workspace-list">
        {loadingList && scenes.length === 0 ? (
          <div className="workspace-empty">Loading drawings...</div>
        ) : filteredScenes.length === 0 ? (
          <div className="workspace-empty">
            No drawings found. Click <strong>New</strong> or{" "}
            <strong>Save to Cloud</strong> to add one.
          </div>
        ) : (
          filteredScenes.map((scene) => {
            const isActive = activeScene?.id === scene.id;
            const isEditing = editingSceneId === scene.id;
            const isBusy = busySceneId === scene.id;

            return (
              <div
                key={scene.id}
                className={`workspace-item${
                  isActive ? " workspace-item--active" : ""
                }`}
              >
                {isEditing ? (
                  <div className="workspace-edit-form">
                    <input
                      type="text"
                      className="workspace-input"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Drawing name"
                      autoFocus
                    />
                    <input
                      type="text"
                      className="workspace-input"
                      value={editFolder}
                      onChange={(e) => setEditFolder(e.target.value)}
                      placeholder="Folder (optional)"
                      list="workspace-folder-suggestions"
                    />
                    <datalist id="workspace-folder-suggestions">
                      {folders.map((f) => (
                        <option key={f} value={f} />
                      ))}
                    </datalist>
                    <div className="workspace-edit-buttons">
                      <button
                        type="button"
                        className="workspace-btn workspace-btn--primary"
                        onClick={() => commitEditing(scene.id)}
                      >
                        {checkIcon}
                        <span>Save</span>
                      </button>
                      <button
                        type="button"
                        className="workspace-btn workspace-btn--ghost"
                        onClick={() => setEditingSceneId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="workspace-item-main"
                      onClick={() => handleOpenScene(scene)}
                      disabled={isBusy}
                    >
                      <div className="workspace-item-title">{scene.name}</div>
                      <div className="workspace-item-meta">
                        {scene.folder && (
                          <span className="workspace-folder-badge">
                            {scene.folder}
                          </span>
                        )}
                        <span>{formatTimestamp(scene.updatedAt)}</span>
                      </div>
                    </button>
                    <div className="workspace-item-actions">
                      <button
                        type="button"
                        className="workspace-icon-btn"
                        onClick={() => startEditing(scene)}
                        title="Rename or move folder"
                      >
                        Edit
                      </button>
                      {confirmDeleteId === scene.id ? (
                        <button
                          type="button"
                          className="workspace-icon-btn workspace-icon-btn--danger"
                          onClick={() => handleDelete(scene.id)}
                          disabled={isBusy}
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="workspace-icon-btn"
                          onClick={() => setConfirmDeleteId(scene.id)}
                          title="Delete drawing"
                        >
                          {TrashIcon}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
