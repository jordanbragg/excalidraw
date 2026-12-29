import { useEffect, useState } from "react";

import type React from "react";

import { appJotaiStore, useAtomValue } from "../app-jotai";
import {
  isFirebaseConfigured,
  signInWithGoogle,
  signOutWorkspace,
  subscribeToWorkspaceAuth,
  workspaceAuthReadyAtom,
  workspaceUserAtom,
} from "../data/workspace";

const isAuthGateEnabled = (): boolean =>
  import.meta.env.VITE_APP_REQUIRE_AUTH === "true";

const getAllowedEmails = (): string[] =>
  (import.meta.env.VITE_APP_ALLOWED_EMAILS || "")
    .split(",")
    .map((e: string) => e.trim().toLowerCase())
    .filter(Boolean);

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const requireAuth = isAuthGateEnabled();
  const user = useAtomValue(workspaceUserAtom);
  const authReady = useAtomValue(workspaceAuthReadyAtom);
  const [error, setError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    if (!requireAuth) {
      return;
    }
    return subscribeToWorkspaceAuth((nextUser) => {
      appJotaiStore.set(workspaceUserAtom, nextUser);
      appJotaiStore.set(workspaceAuthReadyAtom, true);
    });
  }, [requireAuth]);

  if (!requireAuth) {
    return <>{children}</>;
  }

  const cardStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    width: "100%",
    background: "#f8f9fa",
    color: "#1b1b1f",
    fontFamily: "system-ui, -apple-system, sans-serif",
    padding: "1.5rem",
    boxSizing: "border-box",
  };

  const panelStyle: React.CSSProperties = {
    maxWidth: "380px",
    width: "100%",
    background: "#ffffff",
    border: "1px solid #e5e7eb",
    borderRadius: "12px",
    padding: "2rem",
    textAlign: "center",
    boxShadow: "0 4px 20px rgba(0, 0, 0, 0.06)",
  };

  const buttonStyle: React.CSSProperties = {
    marginTop: "1rem",
    width: "100%",
    padding: "0.7rem 1rem",
    borderRadius: "8px",
    border: "none",
    background: "#6965db",
    color: "#ffffff",
    fontSize: "0.95rem",
    fontWeight: 600,
    cursor: signingIn ? "default" : "pointer",
    opacity: signingIn ? 0.7 : 1,
  };

  if (!isFirebaseConfigured()) {
    return (
      <div style={cardStyle}>
        <div style={panelStyle}>
          <h2 style={{ margin: "0 0 0.5rem" }}>Configuration Required</h2>
          <p style={{ margin: 0, color: "#555", fontSize: "0.9rem" }}>
            <code>VITE_APP_FIREBASE_CONFIG</code> must be set to unlock this
            private Excalidraw instance.
          </p>
        </div>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div style={cardStyle}>
        <div style={panelStyle}>
          <p style={{ margin: 0, color: "#555" }}>Checking sign-in...</p>
        </div>
      </div>
    );
  }

  const handleSignIn = async () => {
    setError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      setError(err?.message || "Google sign-in failed");
    } finally {
      setSigningIn(false);
    }
  };

  if (!user) {
    return (
      <div style={cardStyle}>
        <div style={panelStyle}>
          <h2 style={{ margin: "0 0 0.5rem" }}>Private Excalidraw</h2>
          <p style={{ margin: 0, color: "#555", fontSize: "0.9rem" }}>
            Sign in with your authorized Google account to continue.
          </p>
          <button
            type="button"
            style={buttonStyle}
            onClick={handleSignIn}
            disabled={signingIn}
          >
            {signingIn ? "Signing in..." : "Sign in with Google"}
          </button>
          {error && (
            <p style={{ marginTop: "0.75rem", color: "#c5221f", fontSize: "0.85rem" }}>
              {error}
            </p>
          )}
        </div>
      </div>
    );
  }

  const allowedEmails = getAllowedEmails();
  const userEmail = (user.email || "").toLowerCase();
  if (allowedEmails.length > 0 && !allowedEmails.includes(userEmail)) {
    return (
      <div style={cardStyle}>
        <div style={panelStyle}>
          <h2 style={{ margin: "0 0 0.5rem" }}>Access Denied</h2>
          <p style={{ margin: 0, color: "#555", fontSize: "0.9rem" }}>
            <strong>{user.email || "This account"}</strong> is not authorized to
            access this private instance.
          </p>
          <button
            type="button"
            style={buttonStyle}
            onClick={() => void signOutWorkspace()}
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};
