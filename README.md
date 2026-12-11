# DukaanMitra — Voice + Photo Stock Assistant for Kirana Shops

DukaanMitra helps busy Indian kirana shop owners manage stock and supplier orders hands-free using supplier bill photos, PDFs, voice recordings (Telugu, Hindi, or English), or typed text — powered by Google Gemini, `@google/adk`, Supabase Postgres, and Brevo.

---

## Architecture

```text
React + Vite (Vercel)
   │  HTTPS + JWT Bearer Token
   ▼
Express API (Render)
   ├── /api/extract  ──▶ Gemini API (Image / PDF / WAV Audio / Text -> Strict JSON + Zod)
   ├── /api/runs     ──▶ @google/adk LlmAgent + InMemoryRunner
   │                        ├── save_plan (must run first)
   │                        ├── verify_bill_total (deterministic JS calculator)
   │                        ├── lookup_inventory / find_supplier / find_low_stock (Supabase)
   │                        ├── ask_user (pauses run until owner answers)
   │                        └── propose_stock_update / propose_supplier_order (PENDING only)
   └── /api/actions/:id/approve
                        ├── Atomic conditional lock (pending -> processing)
                        ├── stock_update   -> Postgres RPC apply_stock_update()
                        └── supplier_order -> Brevo HTTP API v3 (no auto-retry on timeout)
```

---

## Why Multimodal Helps Kirana Owners

1. **Bill Photos Replace Typing 20+ Lines:** Wholesale bills have handwritten or dot-matrix line items, quantities, and totals. Gemini extracts them into an editable confirmation table so the owner only fixes yellow low-confidence fields.
2. **Hands-Free Voice in Regional Languages:** At a busy counter, owners can speak naturally in Telugu, Hindi, or English (e.g., *"Rice is almost over, order more from my supplier"*). Audio is normalized to WAV in the browser when needed and transcribed alongside intent extraction.
3. **Human-in-the-Loop Safety:** Extraction never mutates stock directly, bill math is checked in deterministic code, and the agent can only propose pending actions that execute exclusively when the owner taps **Approve**.

---

## Environment Variables

### `server/.env`

| Variable | Description |
| --- | --- |
| `PORT` | Server port (Render sets this automatically; local default `5001`) |
| `GEMINI_API_KEY` | Google AI Studio / Gemini API key (used by both `@google/genai` and `@google/adk`) |
| `GEMINI_MODEL` | Gemini model ID, e.g. `gemini-2.5-flash` |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (backend only, never exposed to client) |
| `JWT_SECRET` | Random secret string for signing JWT tokens |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 Client ID for Gmail sending |
| `GOOGLE_CLIENT_SECRET` | Google OAuth 2.0 Client Secret |
| `GOOGLE_REDIRECT_URI` | OAuth callback URL (e.g. `http://localhost:5001/api/google/callback` or your Render `/api/google/callback`) |
| `BREVO_API_KEY` | Optional fallback Brevo HTTP API key if Gmail is not connected |
| `FROM_EMAIL` | Optional fallback sender email for Brevo |
| `CLIENT_URL` | Allowed CORS origin(s), comma-separated (e.g. `http://localhost:5173,http://localhost:5175` or your Vercel URL) |

### `client/.env`

| Variable | Description |
| --- | --- |
| `VITE_API_URL` | Backend base URL (e.g. `http://localhost:5001` or your Render URL) |

---

## Local Setup

### 1. Database (Supabase)
1. Create a Supabase project.
2. Open the **SQL Editor** and execute [`server/schema.sql`](server/schema.sql).
   - Creates `users`, `inventory`, `suppliers`, `runs`, `steps`, `actions`, enables RLS on all tables with zero public policies, and installs the atomic `apply_stock_update` function.

### 2. Backend (`/server`)
```bash
cd server
cp .env.example .env
# Fill in GEMINI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET, BREVO_API_KEY, FROM_EMAIL
npm install
npm run seed    # Seeds demo user (raju@kirana.in / demo1234), 10 items (some low), 2 suppliers
npm run dev     # Starts Express on http://localhost:5001
```

### 3. Frontend (`/client`)
```bash
cd client
cp .env.example .env
npm install
npm run dev     # Starts Vite on http://localhost:5173
```

### 4. Automated Tests
```bash
cd server
npm test
```

---

## Deployment

### Backend on Render
1. Create a new **Web Service** on Render connected to this repository.
2. Set **Root Directory** to `server`.
3. **Build Command:** `npm install`
4. **Start Command:** `npm start`
5. **Health Check Path:** `/health`
6. Add all environment variables from `server/.env.example`, setting `CLIENT_URL` to your deployed Vercel frontend URL.

### Frontend on Vercel
1. Import the repository on Vercel.
2. Set **Root Directory** to `client`.
3. **Framework Preset:** Vite (`npm run build`, output `dist`).
4. `client/vercel.json` already configures the SPA rewrite (`/(.*) -> /index.html`) for React Router.
5. Add `VITE_API_URL` pointing to your Render backend URL.

---

## 2-Minute Demo Script

1. **Login (10s):** Open DukaanMitra and click **Use Demo Shop (`raju@kirana.in` / `demo1234`)**. Point out **Stock** showing low-stock items like *Sona Masoori Rice (4 kg)* and *Toor Dal (2 kg)*.
2. **Scan a Supplier Bill (45s):** On Home, tap **Scan Bill**, upload a wholesale bill photo, and select goal *"Add this supplier bill to my stock and check if the total is correct"*. Show the **"Here is what I understood"** table with yellow highlights on uncertain fields. Fix any field and tap **Confirm & Run Assistant**.
3. **Live Plan, Trace & Approval (35s):** Watch the numbered plan, `verify_bill_total` math check, and `lookup_inventory` steps stream live. Click **Approve** on the Stock Update card — verify inventory increases atomically in **Stock**.
4. **Telugu / Hindi Voice Reorder (30s):** Tap **Speak**, say *"బియ్యం అయిపోయాయి, బాలజీ నుండి 25 కిలోలు ఆర్డర్ చేయండి"* (or *"Rice is almost over, order 25 kg from Balaji"*). Confirm the transcript, inspect the Supplier Order email preview card, and tap **Approve** to send via Brevo.
