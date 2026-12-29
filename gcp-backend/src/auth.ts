import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

import type { NextFunction, Request, Response } from "express";

import { config } from "./config.js";

const getAdminAuth = () => {
  if (getApps().length === 0) {
    initializeApp({
      projectId: config.gcpProject || undefined,
    });
  }
  return getAuth();
};

export type TokenCheckResult =
  | { ok: true; uid: string; email: string }
  | { ok: false; status: 401 | 403; message: string };

export const verifyFirebaseToken = async (
  token: string | undefined,
): Promise<TokenCheckResult> => {
  if (!token) {
    return {
      ok: false,
      status: 401,
      message: "Authentication required. Sign in with your Google account.",
    };
  }

  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    const email = decoded.email?.toLowerCase() || "";

    if (config.allowedEmails.length > 0) {
      if (!email || !decoded.email_verified || !config.allowedEmails.includes(email)) {
        return {
          ok: false,
          status: 403,
          message: "Your Google account is not authorized to access this instance.",
        };
      }
    }

    return { ok: true, uid: decoded.uid, email };
  } catch (error) {
    console.warn("Firebase token verification failed:", error);
    return {
      ok: false,
      status: 401,
      message: "Invalid or expired authentication token. Please sign in again.",
    };
  }
};

const extractBearerToken = (header: string | undefined): string | undefined => {
  if (!header?.startsWith("Bearer ")) {
    return undefined;
  }
  return header.slice("Bearer ".length).trim() || undefined;
};

export const createAuthMiddleware =
  (enabled: boolean) =>
  async (req: Request, res: Response, next: NextFunction) => {
    if (!enabled) {
      return next();
    }

    const result = await verifyFirebaseToken(
      extractBearerToken(req.headers.authorization),
    );
    if (!result.ok) {
      return res.status(result.status).json({
        statusCode: result.status,
        message: result.message,
      });
    }

    return next();
  };

export const requireAIAuth = createAuthMiddleware(config.requireAuthForAI);
export const requireShareAuth = createAuthMiddleware(config.requireAuthAll);
