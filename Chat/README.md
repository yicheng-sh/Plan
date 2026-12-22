# CipherChat

[简体中文](./README.zh-CN.md) | **English**

A minimalist, fast, **true end-to-end encrypted (E2EE)**, open-source self-hosted 1-on-1 chat application.

- **Zero-Knowledge Server**: MySQL, Redis, MinIO, and server logs never receive message plaintext, file plaintext, or user private keys.
- **No Hand-Rolled Crypto**: Built strictly on audited standard cryptography — Signal Protocol (`X3DH` + `Double Ratchet`) for messages and native `WebCrypto` (`AES-256-GCM`, `SHA-256`, `PBKDF2`) for media & encrypted key backups.
- **Minimal & Restrained**: Clean two-column desktop + single-column mobile PWA layout inspired by Telegram and WhatsApp — zero ads, zero feeds, zero bloat.
- **3-Minute Self-Hosting**: Single `docker compose` stack; clients support connecting to any custom `Server URL`.

---

## Core V1.0 Features

- **Custom Server URL & Minimal Accounts**: Editable `Server URL` with `/api/v1/health` probe, username + bcrypt password registration (no phone/email required), Access/Refresh JWT with automatic silent refresh and login brute-force rate limiting.
- **Contacts & Local Conversations**: Exact-username search only (prevents directory enumeration), block/unblock (server drops blocked messages without queuing), Dexie.js IndexedDB conversations with pin, mute, unread counters, and local delete.
- **Realtime 1-on-1 Chat & Offline Queue**: Gorilla WebSocket gateway with 30s heartbeat, exponential backoff reconnect, offline ciphertext queueing ordered by timestamp, immediate physical deletion upon `client_delivered` ACK, arbitrary-time bidirectional recall, quote-reply jump, copy, forward, typing indicator, and configurable read receipts / online presence privacy.
- **Always-On Signal Protocol E2EE**: Local Identity KeyPair, Signed PreKey, and 50 One-Time PreKeys (auto-replenished when `< 10`), atomic `SELECT ... FOR UPDATE` prekey consumption, 60-digit Safety Number + QR verification, peer key-change warning, and PBKDF2 + AES-256-GCM encrypted `.json` key backup/restore.
- **Burn-After-Reading & Screen Privacy**: Per-chat disappearing timers (`Off / 3s / 5s / 10s / 30s / 1m / 1h / 24h`, quick-enable default `3s`) synced over E2EE, countdown strictly computed on the local clock after read (`msg.read` with offline `burn_read` replay), physical deletion from memory and IndexedDB on expiry, local 4–8 char app passcode lock with idle auto-lock, and automatic Gaussian blur when switching tabs/windows.
- **Encrypted Media, Voice Notes & View-Once Photos**: Images, files (≤ 50 MB), and encrypted voice notes (up to 120s) are encrypted client-side with `AES-256-GCM` + `SHA-256` before direct presigned upload to MinIO (auto-purged after 7 days), with bidirectional contact IDOR checks, lightbox zoom/save, inline audio playback, and view-once photos whose keys are erased on close.
- **Local Zero-Knowledge Search, E2EE Edit & Privacy Notifications**: Client-only IndexedDB full-text search (global & in-chat), Signal-encrypted message editing (in-place update without resetting burn timers), opt-in privacy desktop notifications (never leaking sender names or message plaintext), zero-flicker `Light / Dark / System` theme, `简体中文 / English` toggle, and PWA support.

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph ClientA["Client A (Vue 3 PWA + Signal Protocol + Dexie IndexedDB)"]
        UI_A["UI / Burn Timer / Privacy Lock"]
        CRYPTO_A["Signal X3DH + Double Ratchet & WebCrypto AES-256-GCM"]
        IDB_A["Local IndexedDB (Private Keys, Sessions, Decrypted History)"]
        UI_A <--> CRYPTO_A
        CRYPTO_A <--> IDB_A
    end

    subgraph Server["Self-Hosted Zero-Knowledge Server"]
        NGINX["Nginx (chat_front SPA + Reverse Proxy)"]
        GO["Go Backend (chat_project: Gin HTTP + Gorilla WS + Cron)"]
        MYSQL[("MySQL 8 (Users, Contacts, Public Keys, Offline Ciphertext, Media Index)")]
        REDIS[("Redis 7 (Online Presence & Rate Limiting)")]
        MINIO[("MinIO / S3 (Encrypted Media Blobs Only)")]
        NGINX --> GO
        GO --> MYSQL
        GO --> REDIS
        GO --> MINIO
    end

    subgraph ClientB["Client B (Vue 3 PWA + Signal Protocol + Dexie IndexedDB)"]
        CRYPTO_B["Signal Decrypt & WebCrypto AES-256-GCM"]
        IDB_B["Local IndexedDB"]
        CRYPTO_B <--> IDB_B
    end

    CRYPTO_A -- "Ciphertext Envelopes (WSS/HTTPS)" --> NGINX
    CRYPTO_A -- "Encrypted Blob (Presigned PUT)" --> MINIO
    NGINX -- "Ciphertext Envelopes (WSS/HTTPS)" --> CRYPTO_B
    MINIO -- "Encrypted Blob (Presigned GET)" --> CRYPTO_B
```

---

## 3-Minute Docker Self-Hosting Quickstart

### Prerequisites
- Docker Engine 24+ and Docker Compose v2

### Steps

1. **Configure environment variables**:
   ```bash
   cp deploy/.env.example deploy/.env
   ```
   Edit `deploy/.env` and **replace `CHAT_JWT_SECRET` and database/MinIO passwords** with strong random values.

2. **Start the entire stack**:
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
   ```

3. **Open the web client**:
   Visit `http://localhost:8080` (or your reverse-proxied HTTPS domain). The login screen automatically probes `/api/v1/health` and lets you register your first account.

> **Public Deployment Security Checklist (MUST CHANGE)**:
> 1. **`CHAT_MINIO_PUBLIC_ENDPOINT`**: MUST be set to your browser/mobile-reachable LAN IP or public HTTPS MinIO URL (e.g. `https://s3.yourdomain.com` or `http://<host-lan-ip>:9000`) — never leave it pointing to `127.0.0.1:9000` for cross-device or Android clients. Also configure MinIO bucket CORS to allow `PUT` and `GET` from your web origin.
> 2. **`CHAT_CORS_ALLOW_ORIGINS`**: Replace `*` with your exact frontend origin whitelist (e.g. `https://chat.yourdomain.com`).
> 3. **Secrets & Passwords**: Replace `CHAT_JWT_SECRET` (≥ 32 random chars), `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD`, and `MINIO_SECRET_KEY` with strong unique credentials.

---

## Environment Variables (`deploy/.env`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `CHAT_WEB_PORT` | `8080` | Host port exposed by `chat_front` (Nginx) |
| `CHAT_BACKEND_PORT` | `8090` | Host port exposed by `chat_project` (Go API & WS) |
| `CHAT_SERVER_MODE` | `release` | Gin server mode (`debug` or `release`) |
| `CHAT_JWT_SECRET` | *(must change)* | HMAC-SHA256 signing secret for JWT tokens (≥ 32 chars) |
| `CHAT_CORS_ALLOW_ORIGINS` | `*` | Comma-separated allowed origins for custom Server URL access |
| `MYSQL_ROOT_PASSWORD` | `root_change_me` | MySQL 8 root password |
| `MYSQL_DATABASE` | `chat_db` | MySQL database name |
| `MYSQL_USER` | `chat_user` | MySQL application user |
| `MYSQL_PASSWORD` | `chat_password` | MySQL application password |
| `REDIS_PASSWORD` | *(empty)* | Redis 7 auth password (optional) |
| `MINIO_ACCESS_KEY` | `minioadmin` | MinIO S3 access key |
| `MINIO_SECRET_KEY` | `minioadmin123` | MinIO S3 secret key |
| `MINIO_BUCKET` | `chat-media` | Bucket for encrypted `.enc` media blobs |
| `MINIO_API_PORT` | `9000` | MinIO S3 API port |
| `MINIO_CONSOLE_PORT` | `9001` | MinIO Web Console port |
| `CHAT_MINIO_PUBLIC_ENDPOINT` | *(empty)* | Browser/mobile-reachable LAN IP or HTTPS MinIO URL used to sign presigned PUT/GET URLs |
| `CHAT_MEDIA_MAX_FILE_SIZE_MB` | `50` | Maximum encrypted file size in MB |
| `CHAT_MEDIA_RETENTION_DAYS` | `7` | Days before expired encrypted media objects are auto-purged |
| `CHAT_RTC_STUN_URLS` | *(built-in STUN)* | Comma-separated WebRTC STUN URLs for E2EE voice/video calls |
| `CHAT_RTC_TURN_URLS` | *(empty)* | Comma-separated TURN/TURNS relay URLs for symmetric NAT / cellular networks |
| `CHAT_RTC_TURN_USERNAME` | *(empty)* | Static TURN username (optional if using `CHAT_RTC_TURN_SHARED_SECRET`) |
| `CHAT_RTC_TURN_CREDENTIAL` | *(empty)* | Static TURN credential (optional if using `CHAT_RTC_TURN_SHARED_SECRET`) |
| `CHAT_RTC_TURN_SHARED_SECRET` | *(empty)* | Coturn HMAC `static-auth-secret` for short-lived ephemeral TURN credentials |
| `CHAT_RTC_TURN_TTL_SECONDS` | `3600` | Ephemeral TURN credential TTL in seconds |

---

## Cryptographic Design

1. **1-on-1 Messaging (Signal Protocol)**:
   - On first sign-in, each client generates an Identity KeyPair, Signed PreKey, and 50 One-Time PreKeys locally. Private keys remain strictly inside browser `IndexedDB`; only public keys are uploaded to `/api/v1/keys/bundle`.
   - The first message to a peer fetches their public key bundle (atomically consuming 1 One-Time PreKey via `SELECT ... FOR UPDATE`), completes an **X3DH** handshake, and establishes a **Double Ratchet** session providing forward secrecy and post-compromise security.
   - Any byte tampering fails Signal MAC verification cleanly without crashing the client.
2. **Media & File Encryption**:
   - Every image or file is encrypted in-browser with a fresh random 256-bit `AES-GCM` key and 96-bit `IV`, hashed with `SHA-256`, and uploaded directly to MinIO via presigned URL.
   - The `object_key`, `file_key_b64`, `iv_b64`, `sha256`, filename, and MIME type travel exclusively inside the Signal-encrypted message envelope.
3. **Encrypted Key Backup**:
   - Exported `.json` key backups are derived from your passphrase with `PBKDF2-SHA256` (310,000 iterations) and encrypted with `AES-256-GCM`.

---

## Honest Security Boundary

We believe privacy software must be transparent about both its strengths and its limits:

### What CipherChat Protects Against
- **Server compromise or database leaks**: Server DB, Redis, MinIO, and logs contain only public keys and unreadable ciphertext; offline envelopes are physically deleted upon client delivery ACK.
- **Network eavesdropping & MITM attacks**: End-to-end encryption combined with out-of-band 60-digit Safety Number / QR verification detects active key substitution.
- **Retroactive decryption of historical traffic**: Double Ratchet forward secrecy ensures compromising current state does not decrypt past messages.
- **Object storage exposure**: Downloading raw `.enc` blobs from MinIO yields only authenticated ciphertext without keys or original filenames.

### What CipherChat Cannot Protect Against
- **Compromised endpoint devices**: Malware, keyloggers, or malicious browser extensions on a sender's or recipient's device can read decrypted content on screen or in local storage.
- **Screenshots & external photography**: Disappearing timers, view-once images, and background blur reduce casual shoulder-surfing, but no web app can technically stop OS-level screenshots or a second camera photographing the screen.
- **Traffic metadata**: The server necessarily observes IP addresses, timestamps, and which user IDs communicate (sender/receiver routing metadata).
- **Browser storage eviction**: Clearing browser site data deletes local private keys unless you exported an encrypted backup beforehand.

---

## Development & Verification Commands

```bash
# Backend (chat_project/)
cd chat_project
go vet ./...
go build ./...
go test -v ./...

# Frontend (chat_front/)
cd chat_front
npm install
npm run typecheck
npm run lint:check
npm run test:unit
npm run test:e2e
npm run build
```

---

## License

Licensed under the [GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)](./LICENSE).
