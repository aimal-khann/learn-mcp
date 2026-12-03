# Step 4: D1 Setup, Secrets, Deploy & Test Guide

## 1. Create the Cloudflare D1 Database
```powershell
cd "e:\MCP Compitation\learn-mcp\step-04-auth"
npx wrangler d1 create learn-mcp-auth
```
Copy the `database_id` printed by Wrangler into `wrangler.jsonc` (replacing `"REPLACE_WITH_D1_DATABASE_ID"`).

## 2. Apply the Better Auth D1 Migration
```powershell
npx wrangler d1 migrations apply learn-mcp-auth --remote
```
*(If asked to confirm, type `y`. This creates all 15 Better Auth + Organization + OAuth tables in your remote D1 database.)*

## 3. Set Production Secrets (Never Commit Secrets!)
1. Generate a random secret:
   ```powershell
   node -e "console.log(crypto.randomUUID() + crypto.randomUUID())"
   ```
2. Save it to Cloudflare:
   ```powershell
   npx wrangler secret put BETTER_AUTH_SECRET
   ```
   *(Paste the generated secret when prompted.)*
3. Set your Worker's public URL:
   ```powershell
   npx wrangler secret put BETTER_AUTH_URL
   ```
   *(Paste `https://learn-mcp-step-04.aimal-khan.workers.dev` — no trailing slash!)*

## 4. Deploy to Cloudflare
```powershell
npm run deploy
```
Live MCP URL: `https://learn-mcp-step-04.aimal-khan.workers.dev/mcp`

## 5. Connect & Sign In from Claude & ChatGPT
1. Add `https://learn-mcp-step-04.aimal-khan.workers.dev/mcp` in **Claude** and **ChatGPT** (with OAuth enabled / default).
2. A browser window will open your **`/login`** page:
   - Click **Create Account**, enter your name, email, and password (8+ chars), and submit.
   - Click **Allow Access** on the **`/consent`** page.
3. Back in Claude & ChatGPT, test:
   - *"Create a note for Karachi Foods: called Ali, wants price list."*
   - *"List my notes."*
   - *"List company members."* *(succeeds because first sign-up creates a personal company with `admin` role!)*
4. Save screenshots as `claude.png` and `chatgpt.png` (inside `step-04-auth/` and `step-04-auth/screenshots/`).

## 6. Record Milestone 1 Project Defence (<= 5 Minutes)
Record a screen+voice video covering:
1. It works in Claude or ChatGPT (<1 min).
2. One tool end-to-end in code (`create_note`: schema → `authenticateMcpRequest` + D1 membership → `org:<orgId>:user:<userId>:note:<id>` in KV → response).
3. One tenant-isolation decision (`orgId` comes from the verified token/D1 `member` table, never from tool input, and prefixes every KV key).
4. One thing you reviewed or adjusted.

Add the video link to `NOTES.md`, then commit, tag **`step-04-done`**, and push!

