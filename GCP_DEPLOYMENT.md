# Self-Hosting Excalidraw (100% on GCP)

This guide deploys the complete, subscription-free Excalidraw stack to your own Google Cloud / Firebase project:

- **Firebase Hosting** — serves the static Excalidraw SPA/PWA globally with automatic HTTPS
- **Firebase Authentication (Google Sign-In)** — secures your personal cloud workspace and gates AI usage to your account
- **Cloud Firestore + Firebase Storage** — persists:
  - Your personal **"My Drawings"** multi-board cloud workspace (with folders, embedded images, and synced shape libraries)
  - End-to-end encrypted live collaboration room snapshots and shared images
- **Cloud Run (`gcp-backend/`)** — one unified, scale-to-zero Node.js service providing:
  - **Shareable read-only links** (`POST /api/v2/post/`, `GET /api/v2/:id`) stored in your GCS bucket
  - **Live Collaboration WebSocket relay** (Socket.IO supporting Excalidraw v1 & v2 protocols)
  - **Generative AI** (`/v1/ai/text-to-diagram/chat-streaming` & `/v1/ai/diagram-to-code/generate-streaming`) powered by **Vertex AI (Gemini)** via Cloud Run's built-in service account (no API keys required)

---

## Prerequisites

Install the CLIs on any machine with internet access (or use **Google Cloud Shell**, which has both pre-installed):

- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install)
- [Firebase CLI](https://firebase.google.com/docs/cli): `npm install -g firebase-tools`
- Node.js `>=22.13` with `corepack` (already installed on this server)
- A GCP project on the **Blaze (pay-as-you-go)** plan (required for Cloud Run & Vertex AI; personal usage typically stays inside free tiers or costs pennies/month)

---

## Step 1: Set Your Shell Variables

Pick your project ID, region, and the Google email you'll sign in with:

```bash
export PROJECT_ID="my-excalidraw-prod"       # must be globally unique
export REGION="us-central1"
export YOUR_EMAIL="you@gmail.com"
export STORAGE_BUCKET="${PROJECT_ID}.firebasestorage.app"
```

Sign in to both CLIs:

```bash
gcloud auth login
firebase login
```

---

## Step 2: Create (or Select) the GCP Project & Enable APIs

If creating a new project:

```bash
gcloud projects create "$PROJECT_ID" --name="Excalidraw"
```

Select the project and link your billing account in the [GCP Billing Console](https://console.cloud.google.com/billing) if you haven't already:

```bash
gcloud config set project "$PROJECT_ID"
```

Enable all required GCP APIs in one command:

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  firestore.googleapis.com \
  storage.googleapis.com \
  aiplatform.googleapis.com \
  firebase.googleapis.com \
  firebasehosting.googleapis.com \
  identitytoolkit.googleapis.com
```

---

## Step 3: Set Up Firebase (Firestore, Storage, Google Auth)

1. **Add Firebase to your GCP project:**
   - Open [console.firebase.google.com](https://console.firebase.google.com/) → **Add project** → select your existing `$PROJECT_ID`.
   - *(Or via CLI: `firebase projects:addfirebase "$PROJECT_ID"`)*
2. **Create Cloud Firestore:**
   - Firebase Console → **Build → Firestore Database → Create database**
   - Choose **Standard edition**, location `nam5` (or `$REGION`), and start in **Production mode** (we deploy our exact rules next).
3. **Enable Firebase Storage:**
   - Firebase Console → **Build → Storage → Get started** → start in **Production mode** in the same region.
   - Verify the bucket name in the console matches `$STORAGE_BUCKET` (`<project-id>.firebasestorage.app`; older projects may use `<project-id>.appspot.com`). Update `export STORAGE_BUCKET=...` if different.
4. **Enable Google Sign-In:**
   - Firebase Console → **Build → Authentication → Get started**
   - **Sign-in method → Google → Enable** → set support email → **Save**.
5. **Create a Web App & grab the config JSON:**
   - Firebase Console → **Project Settings (gear icon) → Your apps → Add app (`</>`)** → name it `excalidraw-web` → register.
   - Copy the `firebaseConfig` object (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`) — you'll put this into `.env.production.local` in Step 5.
6. **Point `.firebaserc` at your project, lock rules to `$YOUR_EMAIL`, & deploy security rules:**

   ```bash
   sed -i "s/excalidraw-prod/${PROJECT_ID}/g" .firebaserc
   sed -i "s/YOUR_EMAIL/${YOUR_EMAIL}/g" firebase-project/firestore.rules firebase-project/storage.rules
   firebase deploy --only firestore:rules,storage
   ```

   > **Owner-only lockdown:** Both `firestore.rules` and `storage.rules` deny all anonymous access and all other Google accounts—only your verified `$YOUR_EMAIL` can read or write. (If deploying via GitHub Actions, leave `YOUR_EMAIL` as a placeholder in git and CI will inject `vars.ALLOWED_EMAILS` automatically.)

7. **Configure CORS on your Storage bucket** (required so the browser can fetch images from Firebase Storage):

   ```bash
   sed -i "s/YOUR-PROJECT-ID/${PROJECT_ID}/g" firebase-project/cors.json
   gcloud storage buckets update "gs://${STORAGE_BUCKET}" \
     --cors-file=firebase-project/cors.json
   ```

---

## Step 4: Deploy the Unified Cloud Run Backend (`gcp-backend/`)

Create a dedicated least-privilege service account for Cloud Run:

```bash
export SA_NAME="excalidraw-backend-sa"
export SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud iam service-accounts create "$SA_NAME" \
  --display-name="Excalidraw Cloud Run Backend"

# Allow calling Vertex AI (Gemini)
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/aiplatform.user"

# Allow MCP endpoint to read/write your Firestore drawings (`users/{uid}/scenes`)
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/datastore.user"

# Allow MCP endpoint to resolve your Firebase UID from ALLOWED_EMAILS
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/firebaseauth.viewer"

# Allow reading/writing encrypted share-link blobs in your Storage bucket
gcloud storage buckets add-iam-policy-binding "gs://${STORAGE_BUCKET}" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/storage.objectAdmin"
```

Deploy `gcp-backend/` directly from source (Cloud Build builds `gcp-backend/Dockerfile` remotely—no local Docker needed). Using `--env-vars-file` avoids `gcloud` comma-escaping issues in `ALLOWED_ORIGINS` / `ALLOWED_EMAILS`:

```bash
cat > /tmp/cloudrun-env.yaml <<EOF
GOOGLE_CLOUD_PROJECT: "${PROJECT_ID}"
GOOGLE_CLOUD_LOCATION: "${REGION}"
VERTEX_AI_LOCATION: "global"
GCS_BUCKET: "${STORAGE_BUCKET}"
ALLOWED_ORIGINS: "https://${PROJECT_ID}.web.app,https://${PROJECT_ID}.firebaseapp.com"
APP_URL: "https://${PROJECT_ID}.web.app"
REQUIRE_AUTH_ALL: "true"
REQUIRE_AUTH_FOR_AI: "true"
ALLOWED_EMAILS: "${YOUR_EMAIL}"
AI_TEXT_MODEL: "gemini-3.5-flash"
AI_CODE_MODEL: "gemini-3.5-flash"
MCP_API_KEY: "${MCP_API_KEY:-}"
EOF

gcloud run deploy excalidraw-backend \
  --source ./gcp-backend \
  --region "$REGION" \
  --service-account "$SA_EMAIL" \
  --allow-unauthenticated \
  --session-affinity \
  --timeout=3600 \
  --min-instances=0 \
  --max-instances=2 \
  --memory=512Mi \
  --cpu=1 \
  --env-vars-file=/tmp/cloudrun-env.yaml
```

> **Why those Cloud Run flags matter:**
> - `--session-affinity` keeps Socket.IO polling + WebSocket upgrade sticky to the same container instance.
> - `--timeout=3600` allows live collaboration WebSocket sessions to stay open up to 60 minutes before transparent reconnect.
> - `REQUIRE_AUTH_ALL=true` + `ALLOWED_EMAILS=${YOUR_EMAIL}` verifies your Firebase Google ID token on **every** endpoint (Share Links, Live Collab WebSockets, and Vertex AI) so unauthorized callers receive `401`/`403` and cannot write to GCS or consume Vertex AI quota.
> - `--max-instances=2` caps scale-out as a billing guardrail.
> - `--env-vars-file` safely passes comma-separated values like `ALLOWED_ORIGINS` without `gcloud` delimiter escaping.

Capture and verify your Cloud Run URL:

```bash
export BACKEND_URL="$(gcloud run services describe excalidraw-backend --region "$REGION" --format='value(status.url)')"
echo "Backend URL: $BACKEND_URL"
curl -sS "${BACKEND_URL}/health"
```

Expected response:
```json
{"ok":true,"storage":"gcs","authAllRequired":true,"aiAuthRequired":true}
```

---

## Step 5: Build & Deploy the Frontend to Firebase Hosting

1. Copy the environment template:

   ```bash
   cp .env.production.local.example .env.production.local
   ```

2. Edit `.env.production.local` and set:
   - `VITE_APP_WS_SERVER_URL` = your `$BACKEND_URL` (no trailing slash)
   - `VITE_APP_BACKEND_V2_GET_URL` = `${BACKEND_URL}/api/v2/`
   - `VITE_APP_BACKEND_V2_POST_URL` = `${BACKEND_URL}/api/v2/post/`
   - `VITE_APP_AI_BACKEND` = your `$BACKEND_URL`
   - `VITE_APP_FIREBASE_CONFIG` = single-line JSON copied from Step 3.5
   - `VITE_APP_ALLOWED_EMAILS` = your `$YOUR_EMAIL`
   - Keep `VITE_APP_SELF_HOSTED=true`, `VITE_APP_REQUIRE_AUTH=true`, `VITE_APP_DISABLE_SENTRY=true`, `VITE_APP_ENABLE_TRACKING=false`, and the blanked `VITE_APP_PLUS_*` overrides.

3. Verify your env overrides (fails fast if anything still points to `excalidraw.com`), install dependencies, and build the production bundle:

   ```bash
   node scripts/verify-selfhosted-env.mjs
   pnpm install --frozen-lockfile
   pnpm build:app:docker
   ```

   > **Note on Ubuntu `corepack@0.24.0`:** If `pnpm` is not on your `PATH` and `corepack pnpm` throws `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING`, install `pnpm` directly (`curl -fsSL https://get.pnpm.io/install.sh | sh -`) or run the cached binary directly (`node ~/.cache/node/corepack/pnpm/11.28.12/bin/pnpm.cjs --dir excalidraw-app build:app:docker`).

4. Deploy to Firebase Hosting (from the repo root):

   ```bash
   firebase deploy --only hosting
   ```

Your app is now live at **`https://<PROJECT_ID>.web.app`**!

---

## Step 6: Optional Custom Domain (e.g. `draw.yourdomain.com`)

1. Firebase Console → **Hosting → Add custom domain** → follow the DNS TXT/A record instructions (Firebase provisions an automatic SSL cert).
2. Add your custom domain in three places so Auth, Storage, and CORS all accept it:
   - **Firebase Auth:** Firebase Console → **Authentication → Settings → Authorized domains → Add domain**
   - **Storage CORS:** add `"https://draw.yourdomain.com"` to `firebase-project/cors.json` and re-run `gcloud storage buckets update "gs://${STORAGE_BUCKET}" --cors-file=firebase-project/cors.json`
   - **Cloud Run CORS:** update `ALLOWED_ORIGINS` on `excalidraw-backend` to include `https://draw.yourdomain.com`.

---

## Verification Checklist

Open `https://<PROJECT_ID>.web.app` and verify every feature:

- [ ] **My Drawings workspace:** Click **My Drawings** (top right or main menu) → **Sign in with Google** → create a drawing, assign a folder, refresh the page, and reopen it from the sidebar.
- [ ] **Auto-save & images:** Paste an image onto an active cloud drawing, wait ~2 seconds for `Saved`, reload in another browser/device signed into the same Google account, and confirm the image loads cleanly.
- [ ] **Shape library sync:** Add shapes to your local library, click **Sync library** in **My Drawings**, and verify they sync to another device.
- [ ] **Shareable read-only link:** Click **Share → Export to link** → open the `#json=...` URL in an incognito window.
- [ ] **Live collaboration:** Click **Share → Start session** → open the `#room=...` URL in a second window → verify live cursors and real-time edits sync.
- [ ] **Vertex AI:** While signed in, open **More Tools (sparkle) → Text to diagram** and **Wireframe to code** → confirm streaming responses from Gemini work without rate limits.

---

## Cost & Maintenance Notes

- **Typical personal cost:**
  - **Firebase Hosting:** Free (10 GB storage, 360 MB/day transfer)
  - **Firestore:** Free (1 GiB storage, 50k reads / 20k writes per day)
  - **Cloud Storage:** Free tier / pennies per GB
  - **Cloud Run:** Free tier (2M requests + 180k vCPU-sec/month; scales to 0 when idle)
  - **Vertex AI (`gemini-3.5-flash`):** Pay-per-token only when you click AI generate (fractions of a cent per diagram)
- **Billing safety net:** Set a **$5/month budget alert** in GCP Console → **Billing → Budgets & alerts** so you are notified immediately of any unexpected usage.
- **Inviting someone later:** Add their Google email to `ALLOWED_EMAILS` (in GitHub Variables / Cloud Run / `firestore.rules` + `storage.rules`) and redeploy—they’ll still be isolated to their own `users/{uid}` workspace while sharing collab/share/AI access.
- **Deploying updates later:**
  - Frontend changes: `pnpm build:app:docker && firebase deploy --only hosting`
  - Backend changes: `gcloud run deploy excalidraw-backend --source ./gcp-backend --region "$REGION"`
  - Security rule changes: `firebase deploy --only firestore:rules,storage`

---

## Step 7: Git Fork Workflow & Automated GitHub Actions CI/CD

### A. Branch strategy for your fork (`jordanbragg/excalidraw`)

Keep `master` untouched as a clean mirror of upstream `excalidraw/excalidraw`, and put all your customizations (`gcp-backend/`, workspace UI, core Excalidraw tweaks) on a dedicated `prod` branch:

```bash
# One-time setup
git remote add upstream https://github.com/excalidraw/excalidraw.git
git checkout -b prod
git push -u origin prod
```

In GitHub (**Settings → Branches**), set **`prod`** as the default branch (optional, recommended so PRs target `prod` automatically). You can also disable upstream workflows you don't need under **Actions → Workflows** (like Crowdin, Sentry, Docker publish).

#### Day-to-day workflow
- **Change `gcp-backend/` or core Excalidraw:** branch off `prod` → open PR into `prod` (GitHub Actions runs `ci-backend` / `ci-frontend` typecheck & build) → merge to `prod` → `.github/workflows/deploy-gcp.yml` automatically deploys only what changed.
- **Pull in upstream Excalidraw updates:**
  ```bash
  git fetch upstream
  git checkout master && git merge --ff-only upstream/master && git push origin master
  git checkout prod && git merge master
  # Resolve any rare conflicts in excalidraw-app/App.tsx, then:
  git push origin prod
  ```
  (Or open a PR from `master` → `prod` on GitHub so CI validates the merge before deploying!)

### B. One-time GCP Workload Identity Federation (keyless GitHub Actions auth)

Run these commands once to let `.github/workflows/deploy-gcp.yml` deploy to your GCP project without storing any service account JSON keys in GitHub:

```bash
export GITHUB_REPO="jordanbragg/excalidraw"
export PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
export DEPLOY_SA="github-deployer"
export DEPLOY_SA_EMAIL="${DEPLOY_SA}@${PROJECT_ID}.iam.gserviceaccount.com"

# 1. Enable IAM Credentials API
gcloud services enable iamcredentials.googleapis.com --project="$PROJECT_ID"

# 2. Create Workload Identity Pool & GitHub OIDC Provider
gcloud iam workload-identity-pools create "github-pool" \
  --project="$PROJECT_ID" \
  --location="global" \
  --display-name="GitHub Actions Pool"

gcloud iam workload-identity-pools providers create-oidc "github-provider" \
  --project="$PROJECT_ID" \
  --location="global" \
  --workload-identity-pool="github-pool" \
  --display-name="GitHub Actions Provider" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository == '${GITHUB_REPO}' && assertion.ref == 'refs/heads/prod'"

# 3. Create the CI deploy service account & grant least-privilege deploy roles
gcloud iam service-accounts create "$DEPLOY_SA" \
  --project="$PROJECT_ID" \
  --display-name="GitHub Actions Deployer"

for ROLE in \
  roles/run.admin \
  roles/cloudbuild.builds.editor \
  roles/artifactregistry.writer \
  roles/storage.admin \
  roles/firebasehosting.admin \
  roles/firebaserules.admin; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:${DEPLOY_SA_EMAIL}" \
    --role="$ROLE"
done

# Allow the deployer SA to attach your Cloud Run runtime SA
gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${DEPLOY_SA_EMAIL}" \
  --role="roles/iam.serviceAccountUser"

# Allow GitHub Actions from your repo to impersonate the deployer SA
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA_EMAIL" \
  --project="$PROJECT_ID" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-pool/attribute.repository/${GITHUB_REPO}" \
  --role="roles/iam.workloadIdentityUser"

# Print the provider resource name to copy into GitHub Actions Variables
echo "GCP_WIF_PROVIDER=projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-pool/providers/github-provider"
echo "GCP_DEPLOY_SA=${DEPLOY_SA_EMAIL}"
echo "GCP_RUNTIME_SA=${SA_EMAIL}"
```

### C. Configure GitHub Repository Variables & Secret

In GitHub (**`jordanbragg/excalidraw` → Settings → Secrets and variables → Actions**):

**Variables tab:**
| Name | Value |
|---|---|
| `GCP_PROJECT_ID` | Your `$PROJECT_ID` |
| `GCP_REGION` | `us-central1` (or your chosen region) |
| `GCS_BUCKET` | `<PROJECT_ID>.firebasestorage.app` |
| `BACKEND_URL` | Your Cloud Run URL from Step 4 (no trailing slash) |
| `ALLOWED_ORIGINS` | `https://<PROJECT_ID>.web.app,https://<PROJECT_ID>.firebaseapp.com` (add custom domain if used) |
| `ALLOWED_EMAILS` | Your Google email (comma-separated if multiple) |
| `GCP_WIF_PROVIDER` | Printed by the script above |
| `GCP_DEPLOY_SA` | `github-deployer@<PROJECT_ID>.iam.gserviceaccount.com` |
| `GCP_RUNTIME_SA` | `excalidraw-backend-sa@<PROJECT_ID>.iam.gserviceaccount.com` |

**Secrets tab:**
| Name | Value |
|---|---|
| `VITE_APP_FIREBASE_CONFIG` | Single-line Firebase Web App JSON config from Step 3.5 |
| `MCP_API_KEY` | Optional: random secret token (`openssl rand -hex 32`) to enable `POST /mcp` |

Once set, any PR merged into `prod` automatically runs typechecks and deploys only the affected layers (`gcp-backend/` → Cloud Run, frontend/core changes → Firebase Hosting, rules changes → Firestore/Storage rules). You can also trigger any deploy manually via **Actions → Deploy Self-Hosted Excalidraw to GCP → Run workflow**.

---

## Step 8: Connect MCP Clients (Create Charts & Diagrams from AI Agents)

Your Cloud Run service exposes a stateless **Streamable HTTP MCP server** at `POST ${BACKEND_URL}/mcp` with 6 tools (`list_drawings`, `get_drawing`, `create_drawing`, `create_chart`, `update_drawing`, `delete_drawing`). Every created or updated drawing returns a direct `#scene=<id>` URL that opens straight into your private Excalidraw app.

1. **Generate a personal MCP bearer token** and redeploy Cloud Run (with `roles/datastore.user` and `roles/firebaseauth.viewer` granted to `$SA_EMAIL` in Step 4):

   ```bash
   export MCP_API_KEY="$(openssl rand -hex 32)"
   echo "Save this token safely: $MCP_API_KEY"
   ```
   Re-run the Step 4 `gcloud run deploy` command (so `MCP_API_KEY` and `APP_URL` are set on Cloud Run), and verify `curl -sS "${BACKEND_URL}/health"` reports `"mcpEnabled":true`.

2. **Connect from any Streamable HTTP MCP client** (Claude Code, Cursor, T3 Code, etc.):

   ```json
   {
     "mcpServers": {
       "excalidraw": {
         "type": "http",
         "url": "https://YOUR-CLOUD-RUN-URL/mcp",
         "headers": {
           "Authorization": "Bearer YOUR_MCP_API_KEY"
         }
       }
     }
   }
   ```
   - **Claude Code CLI:**
     ```bash
     claude mcp add --transport http excalidraw "${BACKEND_URL}/mcp" \
       --header "Authorization: Bearer ${MCP_API_KEY}"
     ```
   - **T3 Code:** Ask your agent to add the MCP server using `t3_mcp_server_update` with your URL and token.


