# Cloud Setup & Secrets Guide (100% Free Tier — $0)

This guide walks you from zero to every `.env` secret and a live HTTPS/WSS deployment of **Krikbuzz Live** using free-tier services (**no credit card required** for Neon, Upstash, Google AI Studio, Groq, Koyeb, or Render).

> **Security rule:** Put real keys **only** in your local `.env` (which is gitignored) and in your cloud host's Environment Variables dashboard. **Never** commit `.env` or paste secret keys into chat or public repos.

---

## Step 1 — Create Free PostgreSQL Database (Neon)

1. Go to [https://console.neon.tech](https://console.neon.tech) and sign up (GitHub or Google sign-in works; no card required).
2. Click **Create project**:
   - Name: `krikbuzz-live`
   - Postgres version: `16` or `17` (latest default)
   - Region: pick the closest region to you and your app host (e.g., `AWS ap-southeast-1` Singapore for India, or `us-east-1` if your host is in US East).
3. On the project dashboard, click **Connect** (or **Connection Details**).
4. Choose **Node.js** / **Connection string** and copy the URI (toggle **Pooled connection** ON for production, or direct for migrations — Neon's standard `postgresql://...` URL with `?sslmode=require` works directly for both in our app).
5. Save it as:
   ```env
   DATABASE_URL=postgresql://neondb_owner:YOUR_PASSWORD@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require
   DATABASE_SSL=true
   ```

*(Alternative: **Supabase** free Postgres works identically — create a project at [supabase.com](https://supabase.com), go to Project Settings → Database → Connection string → URI, and paste into `DATABASE_URL` with `DATABASE_SSL=true`.)*

---

## Step 2 — Create Free Redis for Pub/Sub & Rate Limiting (Upstash)

Needed for **G1 (2-instance WebSocket scaling)** and shared rate limiting across instances. Free tier gives **500,000 commands/month** with no credit card.

1. Go to [https://console.upstash.com](https://console.upstash.com) and sign up.
2. Click **Create Database**:
   - Name: `krikbuzz-redis`
   - Type: **Regional** (Free)
   - Region: match your Neon / host region (e.g., `ap-southeast-1` or `us-east-1`).
   - Eviction: leave default.
3. Open the database page → **Details** → **Connect** → select **`ioredis`** tab.
4. Copy the TLS URL starting with `rediss://default:...` (double `s` for TLS!).
5. Save it as:
   ```env
   REDIS_URL=rediss://default:YOUR_UPSTASH_PASSWORD@xxxx.upstash.io:6379
   ```

> **Tip:** Leaving `REDIS_URL=` empty runs cleanly in single-instance mode (in-memory EventEmitter + rate limiter). Setting it enables Redis pub/sub automatically.

---

## Step 3 — Get Free LLM API Keys (Gemini + optional Groq Failover)

Our app uses **Gemini primary + Groq automatic failover** so if one free-tier quota hits HTTP `429`, the other seamlessly takes over. Having at least one key is required for live AI commentary, grounded Q&A, and AI chat moderation.

### Option A (Primary): Google Gemini Free Tier
1. Go to [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey) and sign in with your Google account.
2. Click **Create API key** → choose or create a free project (no billing account required).
3. Copy the key (`AIza...`).
4. Check which Flash-Lite model appears active in your AI Studio quotas dashboard (`gemini-3.5-flash-lite` or `gemini-3.8-flash` — you can change `GEMINI_MODEL` anytime without editing code).
5. Save:
   ```env
   GEMINI_API_KEY=AIza...
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```

### Option B (Recommended Failover / Alternative): Groq Free Tier
1. Go to [https://console.groq.com/keys](https://console.groq.com/keys) and sign up (no credit card).
2. Click **Create API Key**, name it `krikbuzz-live`, and copy the key (`gsk_...`).
3. Check **Settings → Limits** to confirm your active free-tier model name (`openai/gpt-oss-20b` is the default fast model in `.env.example`).
4. Save:
   ```env
   GROQ_API_KEY=gsk_...
   GROQ_MODEL=openai/gpt-oss-20b
   ```

> **Free-tier quota tip:** The `demo` simulator emits 1 ball every 2.8s (~21 calls/min). If you leave the app running continuously and hit daily RPD limits on your free LLM key, the app automatically degrades commentary/Q&A/moderation to clearly labeled `mode: "fallback"` (never blocking live balls). You can also set `COMMENTARY_LLM_ENABLED=false` during idle testing to save daily quota for evaluation!

---

## Step 4 — Generate `JWT_SECRET` & `VAPID` Keys Locally

Run these two commands in PowerShell inside the project root (`c:\Personal\Project\Acciojob`):

1. **Generate `JWT_SECRET` (48 random bytes → 96 hex chars):**
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
   Paste the output into `JWT_SECRET=...`.

2. **Generate Web Push `VAPID` keys (for Bonus B1 wicket push notifications):**
   ```powershell
   npx web-push generate-vapid-keys
   ```
   Paste the printed `Public Key` and `Private Key` into:
   ```env
   VAPID_PUBLIC_KEY=...
   VAPID_PRIVATE_KEY=...
   VAPID_SUBJECT=mailto:your-email@example.com
   ```

3. **Choose an Admin Login (for `POST /api/matches/:id/simulate`):**
   ```env
   ADMIN_EMAIL=admin@krikbuzz.live
   ADMIN_PASSWORD=pick-a-strong-unique-password-here
   ADMIN_NAME=Match Referee
   ```

---

## Step 5 — Create Your Local `.env`

```powershell
Copy-Item .env.example .env
```

Fill in the values from Steps 1–4. Then verify `.env` is ignored by Git:

```powershell
git status --ignored
```

Make sure `.env` shows under **Ignored files**, never under Untracked/Changes!

---

## Step 6 — Push Repo to GitHub

1. Create a new empty repository on [https://github.com/new](https://github.com/new) named `krikbuzz-live` (Public or Private).
2. Do **not** initialize with README/gitignore (we already have them).
3. Link and push from your local repo:
   ```powershell
   git remote add origin https://github.com/YOUR_USERNAME/krikbuzz-live.git
   git push -u origin main
   ```

---

## Step 7 — Deploy Live HTTPS/WSS App (Free Tier)

Because Krikbuzz Live uses **persistent WebSockets (`/ws`)** and an **always-live background ball simulator**, do **not** use Vercel Serverless Functions for the backend. Deploy the single-origin `Dockerfile` (serves React PWA + `/api/*` + `/ws` together) to **Koyeb** (recommended) or **Render**:

### Option A (Recommended): Koyeb Free Tier
*Why: stays awake as long as WebSocket connections/HTTP streams are active (sleeps only after 1 hour of complete inactivity), no credit card required.*
1. Sign up at [https://app.koyeb.com](https://app.koyeb.com) with GitHub.
2. Click **Create Web Service** → **GitHub** → select `krikbuzz-live` (`main` branch).
3. Builder: **Dockerfile** (auto-detected at repo root).
4. Instance type: **Free** (0.1 vCPU, 512 MB RAM).
5. Region: closest to your Neon/Upstash region (e.g., Washington D.C. or Frankfurt).
6. Port: **`3000`** (exposed HTTP).
7. Health check: HTTP **`GET /api/health`** on port `3000`.
8. Add all Environment Variables from your `.env` (set `NODE_ENV=production`, `SERVE_STATIC=true`, `PUBLIC_BASE_URL=https://YOUR_APP.koyeb.app`, `CORS_ORIGINS=`).
9. Click **Deploy**. Once green, test:
   - `https://YOUR_APP.koyeb.app/api/health` → `{ "status": "ok" }`
   - `https://YOUR_APP.koyeb.app/` → live mobile-first Krikbuzz Live UI!

### Option B: Render Free Tier (using `render.yaml`)
*Note: Render's free tier sleeps after 15 minutes of inactivity and takes ~30–50s to wake on the next request.*
1. Sign up at [https://dashboard.render.com](https://dashboard.render.com) with GitHub.
2. Click **New** → **Blueprint** → select `krikbuzz-live`.
3. Render reads `render.yaml` automatically and prompts you for the secret env vars (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `VAPID_*`).
4. Click **Apply**. After deploy finishes, update `PUBLIC_BASE_URL` to your `https://*.onrender.com` URL.

---

## Step 8 — Running 2 Instances for G1 Verification

To prove Redis pub/sub fan-out across 2 server instances:
- Locally (with `REDIS_URL` pointing to your Upstash DB):
  - Terminal 1: `PORT=3000 SIMULATOR_ENABLED=true npm run start`
  - Terminal 2: `PORT=3001 SIMULATOR_ENABLED=false npm run start`
  - Connect a WebSocket client to `ws://localhost:3001/ws?matchId=demo` and verify it receives balls and chat emitted on port `3000` in `< 1s`!
- Or run our automated test script (added in **MS-6**): `npm run test:scale`.

---

## Quick Checklist Before Sharing the Live Link

- [ ] `GET https://<live-url>/api/health` returns `{"status":"ok"}`
- [ ] `GET https://<live-url>/api/matches` lists match `demo` with live advancing score
- [ ] WebSocket `wss://<live-url>/ws?matchId=demo&since=0` streams `type: "ball"` messages
- [ ] Admin login (`ADMIN_EMAIL` / `ADMIN_PASSWORD`) succeeds; `fan` gets `403` on `/simulate`
- [ ] `GEMINI_API_KEY` / `GROQ_API_KEY` set (verify live commentary & `/ask` return `"mode": "llm"`)
- [ ] `VAPID_PUBLIC_KEY` & `VAPID_PRIVATE_KEY` set (verify Push toggle works over HTTPS)
- [ ] No secrets committed in git (`git log -p | Select-String "AIza|gsk_|rediss://|neondb_owner"` returns nothing)
