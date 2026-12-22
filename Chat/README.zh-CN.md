# CipherChat

**简体中文** | [English](./README.md)

一款**极简、轻快、真端对端加密（E2EE）、开源一键自托管**的 1v1 日常聊天软件。

- **服务端零知识**：MySQL、Redis、MinIO 及任何日志中严禁出现消息明文、文件明文或用户私钥。
- **密码学零自研**：严格采用经过审计的成熟标准协议库——消息全量走 Signal Protocol（`X3DH` + `Double Ratchet`），媒体文件与密钥备份走浏览器原生 `WebCrypto`（`AES-256-GCM`、`SHA-256`、`PBKDF2`）。
- **极简克制**：桌面端两栏 + 移动端单栏 PWA 体验，对标 Telegram/WhatsApp，零广告、零信息流、零冗余功能。
- **3 分钟一键自托管**：`docker compose` 一键部署，客户端登录页支持自定义 `Server URL`。

---

## V1.0 核心特性

- **自定义服务器与极简账号**：登录页可编辑 `Server URL` 并实时探测 `/api/v1/health`；用户名 + bcrypt 密码注册（不强制手机号/邮箱）；Access/Refresh JWT 自动无感刷新 + 登录防爆破限流。
- **联系人与本地会话**：仅支持精确用户名搜索（防全站枚举）；支持拉黑/解除拉黑（被拉黑消息由服务端直接丢弃不入离线队列）；基于 Dexie.js IndexedDB 的本地会话列表，支持置顶、静音、未读红点与本地删除。
- **1v1 实时聊天与离线队列**：Gorilla WebSocket 网关、30 秒心跳保活、指数退避重连、离线密文按序补偿投递、收到 `client_delivered` ACK 后服务端事务物理删除、无时间限制双向撤回、引用回复点击跳转、复制/转发、正在输入与隐私开关。
- **全量 Signal Protocol 端对端加密**：本地生成身份密钥、签名预密钥与 50 个一次性预密钥（余量 `< 10` 自动静默补充）；服务端 `SELECT ... FOR UPDATE` 原子消耗预密钥；60 位安全码 + 二维码核验；对方密钥变更醒目警告；PBKDF2 + AES-256-GCM 加密 `.json` 密钥备份导出/导入。
- **阅后即焚与隐私防窥**：会话级定时销毁（8 档：`关闭 / 3 秒 / 5 秒 / 10 秒 / 30 秒 / 1 分钟 / 1 小时 / 24 小时`，快捷默认 `3 秒`）经 E2EE 同步，**双端严格按本机时钟以对方已读（`msg.read`，离线自动补发 `burn_read`）为起点倒计时**，到期从内存与 IndexedDB 物理删除；本地 4–8 位应用密码锁与切出窗口自动高斯模糊。
- **加密媒体、加密语音条与单次查看图片**：图片、文件（≤ 50 MB）与加密语音条（≤ 120 秒）在端侧以随机 256 位密钥 `AES-256-GCM` 加密并计算 `SHA-256` 后直传 MinIO（双向联系人鉴权防 IDOR，每小时清理超 7 天对象）；支持拖拽/粘贴、内联播放、灯箱缩放保存，以及关闭即刻销毁密钥的「单次查看图片」。
- **本地零知识搜索、E2EE 编辑与隐私通知**：纯本地 IndexedDB 全局与会话内全文搜索、经 Signal 通道加密的原地消息编辑、严格不暴露昵称与明文的隐私桌面通知、无闪烁 `浅色 / 深色 / 跟随系统` 主题、`简体中文 / English` 切换与 PWA 移动端适配。

---

## 系统架构图

```mermaid
flowchart LR
    subgraph ClientA["客户端 A（Vue 3 PWA + Signal Protocol + Dexie IndexedDB）"]
        UI_A["界面 / 阅后即焚定时器 / 防窥密码锁"]
        CRYPTO_A["Signal X3DH + Double Ratchet & WebCrypto AES-256-GCM"]
        IDB_A["本地 IndexedDB（私钥、会话状态、解密后历史）"]
        UI_A <--> CRYPTO_A
        CRYPTO_A <--> IDB_A
    end

    subgraph Server["自托管零知识服务端"]
        NGINX["Nginx（chat_front 静态站点 + 反向代理）"]
        GO["Go 后端（chat_project：Gin HTTP + Gorilla WS + Cron）"]
        MYSQL[("MySQL 8（用户、联系人、公钥包、离线密文、媒体索引）")]
        REDIS[("Redis 7（在线状态与接口限流）")]
        MINIO[("MinIO / S3（仅存无法打开的加密密文）")]
        NGINX --> GO
        GO --> MYSQL
        GO --> REDIS
        GO --> MINIO
    end

    subgraph ClientB["客户端 B（Vue 3 PWA + Signal Protocol + Dexie IndexedDB）"]
        CRYPTO_B["Signal 解密 & WebCrypto AES-256-GCM"]
        IDB_B["本地 IndexedDB"]
        CRYPTO_B <--> IDB_B
    end

    CRYPTO_A -- "密文信封（WSS/HTTPS）" --> NGINX
    CRYPTO_A -- "加密密文直传（预签名 PUT）" --> MINIO
    NGINX -- "密文信封（WSS/HTTPS）" --> CRYPTO_B
    MINIO -- "加密密文直下（预签名 GET）" --> CRYPTO_B
```

---

## 3 分钟 Docker 一键自托管指南

### 环境要求
- Docker Engine 24+ 与 Docker Compose v2

### 启动步骤

1. **复制并配置环境变量**：
   ```bash
   cp deploy/.env.example deploy/.env
   ```
   请务必修改 `deploy/.env` 中的 `CHAT_JWT_SECRET`、MySQL 密码与 MinIO 密钥为高强度随机字符串。

2. **一键构建并启动全部服务**：
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
   ```

3. **访问客户端**：
   浏览器打开 `http://localhost:8080`（或你绑定的 HTTPS 域名），登录页会自动探测 `/api/v1/health` 连通性，随后即可注册账号开始使用。

> **公网部署必改安全清单（生产环境严禁保留默认值）**：
> 1. **`CHAT_MINIO_PUBLIC_ENDPOINT`**：跨设备或移动端访问时必须改为浏览器/手机可达的局域网 IP 或公网 HTTPS 地址（如 `https://s3.example.com` 或 `http://<宿主机局域网IP>:9000`），**不可指向 `127.0.0.1:9000`**，否则其他设备无法上传/下载加密图片、文件与语音条；同时在 MinIO 桶 CORS 中放行你前端域名的 `PUT` / `GET`。
> 2. **`CHAT_CORS_ALLOW_ORIGINS`**：生产环境请填写你真实的前端域名白名单（如 `https://chat.example.com`），不要保留 `*`。
> 3. **高强度凭证**：务必替换 `CHAT_JWT_SECRET`（≥ 32 位随机字符）、`MYSQL_ROOT_PASSWORD`、`MYSQL_PASSWORD` 与 `MINIO_SECRET_KEY`。

---

## 环境变量说明（`deploy/.env`）

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CHAT_WEB_PORT` | `8080` | `chat_front`（Nginx）宿主机端口 |
| `CHAT_BACKEND_PORT` | `8090` | `chat_project`（Go HTTP/WS）宿主机端口 |
| `CHAT_SERVER_MODE` | `release` | Gin 运行模式（`debug` / `release`） |
| `CHAT_JWT_SECRET` | *（必须修改）* | JWT HS256 签名密钥（建议 ≥ 32 字符） |
| `CHAT_CORS_ALLOW_ORIGINS` | `*` | 允许跨域连接的客户端来源列表（逗号分隔） |
| `MYSQL_ROOT_PASSWORD` | `root_change_me` | MySQL 8 root 密码 |
| `MYSQL_DATABASE` | `chat_db` | 数据库名称 |
| `MYSQL_USER` | `chat_user` | 应用数据库账号 |
| `MYSQL_PASSWORD` | `chat_password` | 应用数据库密码 |
| `REDIS_PASSWORD` | *（空）* | Redis 7 密码（可选） |
| `MINIO_ACCESS_KEY` | `minioadmin` | MinIO Access Key |
| `MINIO_SECRET_KEY` | `minioadmin123` | MinIO Secret Key |
| `MINIO_BUCKET` | `chat-media` | 密文媒体存储桶名称 |
| `MINIO_API_PORT` | `9000` | MinIO S3 API 端口 |
| `MINIO_CONSOLE_PORT` | `9001` | MinIO 管理控制台端口 |
| `CHAT_MINIO_PUBLIC_ENDPOINT` | *（空）* | 供跨设备/移动端直传与直下签名的 MinIO 局域网 IP 或公网 HTTPS 地址 |
| `CHAT_MEDIA_MAX_FILE_SIZE_MB` | `50` | 单个加密文件大小上限（MB） |
| `CHAT_MEDIA_RETENTION_DAYS` | `7` | 密文对象自动过期物理清理天数 |
| `CHAT_RTC_STUN_URLS` | *（内置默认 STUN）* | 逗号分隔的 WebRTC STUN 服务器地址 |
| `CHAT_RTC_TURN_URLS` | *（空）* | 逗号分隔的 TURN/TURNS 中继地址（用于对称 NAT / 移动蜂窝网通话穿透） |
| `CHAT_RTC_TURN_USERNAME` | *（空）* | 静态 TURN 用户名（使用 HMAC 临时凭据时可留空） |
| `CHAT_RTC_TURN_CREDENTIAL` | *（空）* | 静态 TURN 凭据（使用 HMAC 临时凭据时可留空） |
| `CHAT_RTC_TURN_SHARED_SECRET` | *（空）* | Coturn `static-auth-secret`，用于动态签发短时 HMAC TURN 凭据 |
| `CHAT_RTC_TURN_TTL_SECONDS` | `3600` | 动态 TURN 凭据有效期（秒） |

---

## 加密原理简述

1. **消息端对端加密（Signal Protocol）**：
   - 首次登录在浏览器本地生成 Identity KeyPair、Signed PreKey 及 50 个 One-Time PreKeys；私钥仅存本地 IndexedDB，仅上传公钥包至服务端。
   - 首次发消息自动拉取对方公钥包（服务端在事务内 `SELECT ... FOR UPDATE` 原子消耗 1 个一次性预密钥），完成 **X3DH** 密钥协商并建立 **Double Ratchet** 双棘轮会话，具备前向保密与后向安全。
   - 任何单字节密文篡改都会被 Signal MAC 校验拦截并安全丢弃。
2. **加密媒体直传**：
   - 图片与文件在上传前由浏览器生成随机 256 位 `fileKey` 和 96 位 `IV`，使用 `AES-256-GCM` 加密并计算密文 `SHA-256`，通过预签名 URL 直传 MinIO。
   - `object_key`、`fileKey`、`IV`、`sha256` 及文件名全部封装进 Signal 加密消息体内发送给对方。
3. **密钥加密备份**：
   - 导出的 `.json` 备份文件通过 `PBKDF2-SHA256`（310,000 次迭代）从用户口令派生密钥并以 `AES-256-GCM` 加密，清空浏览器缓存后可随时导入恢复。

---

## 坦诚的安全边界声明

隐私软件必须对能力边界保持绝对诚实：

### 防什么
- **防服务端窃听与数据库泄露**：MySQL、Redis、MinIO 与服务端日志仅含公钥与不可读密文；离线密文在接收方 ACK 后立即物理删除。
- **防网络中间人窃听**：结合 60 位安全码 / 二维码线下核验，可识破中间人公钥替换攻击。
- **防历史密文事后批量解密**：Double Ratchet 双棘轮前向保密机制使历史通信密文无法被事后反推。
- **防对象存储明文泄露**：直接从 MinIO 控制台下载 `.enc` 对象无法作为原图片或原文件打开。

### 不防什么
- **不防终端设备已被控制**：若发送方或接收方设备本身感染木马、键盘记录器或恶意浏览器扩展，攻击者仍可读取屏幕与本地存储内容。
- **不防系统级截屏与外部拍照**：阅后即焚、单次查看与后台模糊可有效降低旁观偷窥风险，但技术上无法阻止操作系统截屏或使用外部手机拍照。
- **不隐藏通信元数据**：服务端路由消息时必然可见连接 IP、发送时间及通信双方的用户 ID。
- **不防未备份即清空浏览器缓存**：Web 端清除站点数据会永久丢失本地私钥，请务必定期导出加密密钥备份。

---

## 本地开发与门禁命令

```bash
# 后端（chat_project/）
cd chat_project
go vet ./...
go build ./...
go test -v ./...

# 前端（chat_front/）
cd chat_front
npm install
npm run typecheck
npm run lint:check
npm run test:unit
npm run test:e2e
npm run build
```

---

## 开源协议

本项目基于 [GNU Affero General Public License v3.0 or later（AGPLv3）](./LICENSE) 开源。
