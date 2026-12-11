# `chat-connector` Edge Function

Server endpoint for the local Windows Google Messages connector.  
The connector talks **only** to this function using a shared secret header (`x-connector-key`), never with your Supabase `service_role` key.

> **Important:** Store only the **SHA-256 hash** (`CHAT_CONNECTOR_KEY_SHA256`) in Supabase Secrets, and keep the raw connector key on your PC inside the connector app config. Never commit keys to Git.

---

## Step 1: Apply the Database Migrations

Run these SQL files in **Supabase Dashboard → SQL Editor** (in this exact order), or push with `supabase db push` once all pending migrations are checked:

1. `supabase/migrations/20261211010000_quick_chat.sql` (if not already applied on your database)
2. `supabase/migrations/20261211020000_chat_connector.sql`

---

## Step 2: Generate a Connector Key & Its SHA-256 Hash

Open **Windows PowerShell** and run this command once. It generates a random 64-character connector key and computes its SHA-256 hex hash without saving anything to disk:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$key = -join ($bytes | ForEach-Object { $_.ToString("x2") })
$sha = [System.Security.Cryptography.SHA256]::Create()
$hash = -join ($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($key)) | ForEach-Object { $_.ToString("x2") })
Write-Host "CONNECTOR KEY (put in your PC connector): $key"
Write-Host "SHA-256 HEX (put in Supabase secret)    : $hash"
```

If you prefer **Command Prompt (`cmd.exe`)** + Node.js:

```cmd
node -e "const c=require('crypto'); const k=c.randomBytes(32).toString('hex'); const h=c.createHash('sha256').update(k).digest('hex'); console.log('CONNECTOR KEY:', k); console.log('SHA-256 HEX  :', h);"
```

Keep both lines visible until Step 3 is done. Do **not** share the `CONNECTOR KEY`.

---

## Step 3: Set `CHAT_CONNECTOR_KEY_SHA256` in Supabase

Pick **either** option below:

### Option A — Supabase Dashboard (no CLI login needed)
1. Open your project in **Supabase Dashboard → Edge Functions → Secrets**.
2. Click **Add new secret** (or edit existing).
3. Name: `CHAT_CONNECTOR_KEY_SHA256`
4. Value: paste the **SHA-256 HEX** string from Step 2 (64 lowercase hex characters).
5. Save.

### Option B — Supabase CLI (`PowerShell` or `cmd.exe`)
Replace `<SHA256_HEX>` with the 64-character SHA-256 hash from Step 2:

```powershell
supabase secrets set CHAT_CONNECTOR_KEY_SHA256=<SHA256_HEX>
```

---

## Step 4: Deploy the Function

From the repository root in **PowerShell** or **Command Prompt**:

```powershell
supabase functions deploy chat-connector --no-verify-jwt
```

(`supabase/config.toml` also sets `verify_jwt = false` for `chat-connector` only, so it uses `x-connector-key` instead of user JWTs.)

---

## Step 5: Test With `curl`

Replace `<PROJECT_REF>` with your Supabase project reference (for example `abcdefghijklmno`) and `<CONNECTOR_KEY>` with the **raw CONNECTOR KEY** from Step 2 (not the hash).

> On Windows PowerShell, always type **`curl.exe`** (with `.exe`) so PowerShell does not use `Invoke-WebRequest`. In Command Prompt (`cmd.exe`), regular `curl.exe` also works.

### 1) Without the key — MUST return HTTP `401`

**PowerShell:**
```powershell
curl.exe -i -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/chat-connector" `
  -H "Content-Type: application/json" `
  -d "{\"action\":\"whitelist\"}"
```

**Command Prompt (`cmd.exe`):**
```cmd
curl.exe -i -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/chat-connector" -H "Content-Type: application/json" -d "{\"action\":\"whitelist\"}"
```

Expected response: `HTTP/1.1 401 Unauthorized` with `{"error":"Missing x-connector-key header"}`.

### 2) With the key — MUST return HTTP `200` and `{"numbers":[...]}`

**PowerShell:**
```powershell
curl.exe -i -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/chat-connector" `
  -H "Content-Type: application/json" `
  -H "x-connector-key: <CONNECTOR_KEY>" `
  -d "{\"action\":\"whitelist\"}"
```

**Command Prompt (`cmd.exe`):**
```cmd
curl.exe -i -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/chat-connector" -H "Content-Type: application/json" -H "x-connector-key: <CONNECTOR_KEY>" -d "{\"action\":\"whitelist\"}"
```

Expected response: `HTTP/1.1 200 OK` with `{"numbers":["+1...", ...]}`.

---

## Supported Actions (`POST` JSON body)

All actions require header `x-connector-key` and JSON `{ "action": "..." }`:

- `heartbeat`: `{ "action": "heartbeat", "state": "connected", "detail": "..." }` -> `{ "ok": true }`
- `whitelist`: `{ "action": "whitelist" }` -> `{ "numbers": ["+1..."] }`
- `ingest`: `{ "action": "ingest", "backfill": false, "conversations": [...] }` -> `{ "ok": true, "saved": 0, "skipped": [] }`
  - Enforces max **200** messages per ingest, max **20,000** chars per body, max **1 MB** request body.
  - Skips invalid/non-US numbers and any number not in `chat_known_contact_numbers()`.
- `claim_outbox`: `{ "action": "claim_outbox", "limit": 5 }` -> `{ "items": [{ "id", "body", "phone", "bridge_conversation_id" }] }`
- `list_sending`: `{ "action": "list_sending" }` -> `{ "items": [{ "id", "body", "phone", "bridge_conversation_id", "status" }] }`
- `report_outbox`: `{ "action": "report_outbox", "id": "...", "status": "accepted|confirmed|rejected|ambiguous", "detail": "...", "bridge_conversation_id": "..." }` -> `{ "ok": true }`
