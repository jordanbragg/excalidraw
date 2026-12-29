#!/usr/bin/env node
/**
 * Fail-fast verification that a self-hosted production build will not silently
 * fall back to excalidraw.com defaults from `.env.production`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const parseEnvFile = (filePath) => {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const content = fs.readFileSync(filePath, "utf8");
  const result = {};
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    // Handle single- or double-quoted (possibly multi-line) values
    if (
      (value.startsWith("'") && !value.slice(1).includes("'")) ||
      (value.startsWith('"') && !value.slice(1).includes('"'))
    ) {
      const quote = value[0];
      const parts = [value.slice(1)];
      while (++i < lines.length) {
        const nextLine = lines[i];
        const endIdx = nextLine.indexOf(quote);
        if (endIdx !== -1) {
          parts.push(nextLine.slice(0, endIdx));
          break;
        }
        parts.push(nextLine);
      }
      value = parts.join("\n");
    } else if (
      (value.startsWith("'") && value.endsWith("'")) ||
      (value.startsWith('"') && value.endsWith('"'))
    ) {
      value = value.slice(1, -1);
    }

    result[key] = value;
  }
  return result;
};

// Match Vite production precedence: process.env > .env.production.local > .env.production
const env = {
  ...parseEnvFile(path.join(rootDir, ".env.production")),
  ...parseEnvFile(path.join(rootDir, ".env.production.local")),
  ...process.env,
};

const errors = [];

const checkOwnBackendUrl = (key) => {
  const val = (env[key] || "").trim();
  if (!val) {
    errors.push(`${key} is empty (must point to your Cloud Run backend URL)`);
    return;
  }
  if (val.includes("excalidraw.com") || val.includes("REPLACE_ME")) {
    errors.push(`${key} still points to default/placeholder value: ${val}`);
  }
};

checkOwnBackendUrl("VITE_APP_WS_SERVER_URL");
checkOwnBackendUrl("VITE_APP_BACKEND_V2_GET_URL");
checkOwnBackendUrl("VITE_APP_BACKEND_V2_POST_URL");
checkOwnBackendUrl("VITE_APP_AI_BACKEND");

const fbRaw = (env.VITE_APP_FIREBASE_CONFIG || "").trim();
if (!fbRaw) {
  errors.push("VITE_APP_FIREBASE_CONFIG is empty");
} else if (
  fbRaw.includes("excalidraw-room-persistence") ||
  fbRaw.includes("REPLACE_ME") ||
  fbRaw.includes("YOUR-PROJECT-ID")
) {
  errors.push(
    "VITE_APP_FIREBASE_CONFIG still contains upstream/placeholder values",
  );
} else {
  try {
    const parsed = JSON.parse(fbRaw);
    for (const field of ["apiKey", "projectId", "storageBucket"]) {
      if (!parsed[field]) {
        errors.push(`VITE_APP_FIREBASE_CONFIG is missing "${field}"`);
      }
    }
  } catch (err) {
    errors.push(`VITE_APP_FIREBASE_CONFIG is not valid JSON: ${err.message}`);
  }
}

if (env.VITE_APP_SELF_HOSTED !== "true") {
  errors.push('VITE_APP_SELF_HOSTED must be "true"');
}
if (env.VITE_APP_ENABLE_TRACKING === "true") {
  errors.push('VITE_APP_ENABLE_TRACKING must not be "true"');
}
if (env.VITE_APP_DISABLE_SENTRY !== "true") {
  errors.push('VITE_APP_DISABLE_SENTRY must be "true"');
}

for (const clearedKey of [
  "VITE_APP_PLUS_LP",
  "VITE_APP_PLUS_APP",
  "VITE_APP_PLUS_EXPORT_PUBLIC_KEY",
  "VITE_APP_LIBRARY_BACKEND",
]) {
  if ((env[clearedKey] || "").trim() !== "") {
    errors.push(`${clearedKey} should be blanked out in .env.production.local`);
  }
}

if (errors.length > 0) {
  console.error("Self-hosted production env verification FAILED:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log("Self-hosted production env verification passed.");
