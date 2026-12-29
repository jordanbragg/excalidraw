const parseCsv = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

export const config = {
  port: Number(process.env.PORT || 8080),
  allowedOrigins: parseCsv(process.env.ALLOWED_ORIGINS),
  gcsBucket: process.env.GCS_BUCKET?.trim() || "",
  localShareDir: process.env.LOCAL_SHARE_DIR?.trim() || "/tmp/excalidraw-shares",
  gcpProject:
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.GCP_PROJECT?.trim() ||
    "",
  gcpLocation:
    process.env.VERTEX_AI_LOCATION?.trim() ||
    process.env.GOOGLE_CLOUD_LOCATION?.trim() ||
    "global",
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || "",
  aiTextModel: process.env.AI_TEXT_MODEL?.trim() || "gemini-3.5-flash",
  aiCodeModel: process.env.AI_CODE_MODEL?.trim() || "gemini-3.5-flash",
  // When true, every route (AI, share links, and Socket.IO collab) requires a
  // verified Firebase ID token matching ALLOWED_EMAILS.
  requireAuthAll: process.env.REQUIRE_AUTH_ALL === "true",
  requireAuthForAI:
    process.env.REQUIRE_AUTH_ALL === "true" ||
    process.env.REQUIRE_AUTH_FOR_AI === "true",
  allowedEmails: parseCsv(process.env.ALLOWED_EMAILS).map((email) =>
    email.toLowerCase(),
  ),
  mcpApiKey: process.env.MCP_API_KEY?.trim() || "",
  mcpOwnerUid: process.env.MCP_OWNER_UID?.trim() || "",
  appUrl:
    process.env.APP_URL?.trim().replace(/\/+$/, "") ||
    parseCsv(process.env.ALLOWED_ORIGINS)[0]?.replace(/\/+$/, "") ||
    "",
  localWorkspaceDir:
    process.env.LOCAL_WORKSPACE_DIR?.trim() || "/tmp/excalidraw-workspace",
  maxShareBytes: 4 * 1024 * 1024, // 4 MiB
} as const;

export const isOriginAllowed = (origin: string | undefined): boolean => {
  if (!origin || config.allowedOrigins.length === 0) {
    return true;
  }
  if (config.allowedOrigins.includes("*")) {
    return true;
  }
  return config.allowedOrigins.includes(origin);
};
