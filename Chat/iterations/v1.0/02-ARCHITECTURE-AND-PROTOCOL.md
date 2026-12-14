# V1.0 技术架构、数据模型与加密协议规格（对齐 `BestProject` 框架）

> 本架构 1:1 延续 `BestProject`（`poker_project` + `poker_front`）的分层目录、配置体系、日志规范与测试门禁，剔除扑克与链上模块，聚焦极简 E2EE 聊天核心。

## 1. 技术栈与 Monorepo 目录结构

### 技术栈
- **后端（`chat_project/`）**：Go 1.24+（module 名 `Chat`）、Gin、Gorilla WebSocket、GORM + MySQL 8、Redis 7（`go-redis/v9`）、MinIO（S3 兼容）、zap、viper、robfig/cron、Prometheus
- **前端（`chat_front/`）**：Vue 3、TypeScript、Vite、Element Plus、Axios、Vue Router、Vuex、Less、Dexie.js（IndexedDB）、Vitest、Playwright、ESLint（预留 Capacitor 移动端打包能力）
- **加密层**：标准 Signal Protocol 库（如 `@privacyresearch/libsignal-protocol-typescript` 或 WASM 版 `vodozemac`）+ 浏览器原生 `WebCrypto API`（AES-256-GCM / SHA-256 / PBKDF2）
- **部署（`deploy/`）**：Docker + `docker-compose.yml`（一键自托管）

### Monorepo 目录规划
```text
Chat/
├── AGENTS.md                         # 权威工程与日志/测试规范（对齐 BestProject）
├── iterations/                       # 版本迭代文档（当前目录）
├── chat_project/                     # Go 主后端（对齐 poker_project/）
│   ├── main.go                       # 入口：调用 src/cmd.Start()
│   ├── go.mod                        # module Chat
│   ├── migrations/                   # MySQL DDL 迁移脚本
│   ├── test/                         # 后端集成与 WS 测试
│   ├── Dockerfile
│   └── src/
│       ├── cmd/cmd.go                # 启动顺序与优雅关闭
│       ├── config/
│       │   ├── config.yaml           # 唯一后端配置源（支持环境变量覆盖）
│       │   └── config.go             # viper 加载器
│       ├── global/global.go          # Logger(zap), DB(gorm), Redis, MinIO
│       ├── middleware/
│       │   ├── auth.go               # JWT 鉴权 + jwt.whitelist 白名单
│       │   ├── rate_limit.go         # 登录与接口限流
│       │   └── corsMiddleware.go     # 跨域处理
│       ├── router/
│       │   ├── router.go             # SetupRouter(...)
│       │   ├── http/handler.go       # HTTP 路由注册
│       │   └── theWebsocket/         # WS 核心路由、Hub、心跳、消息分发
│       ├── api/
│       │   ├── http_controller/      # Auth/User/Contact/Key/Media 控制器
│       │   └── websocket_controller/ # WS 事件解析与分发控制器
│       ├── service/                  # user/contact/key/media/websocket_service.go
│       ├── dao/
│       │   ├── *.go                  # HTTP 业务 DAO（含事务封装）
│       │   └── wsdao/                # 专供 WS 层的 DAO（离线队列、拉黑校验）
│       ├── model/
│       │   ├── http_model/           # 请求/响应 DTO 与表模型
│       │   ├── webSocket_model/      # WS 信封、事件与在线状态模型
│       │   └── crypto_model/         # 公钥包与预密钥模型
│       ├── theValidator/             # 自定义参数校验器
│       ├── pkg/metrics/              # Prometheus /metrics 指标
│       └── utils/                    # JWT、bcrypt、工具函数、WS 指标
├── chat_front/                       # Vue 3 用户端（对齐 poker_front/）
│   ├── index.html
│   ├── package.json
│   ├── vite.config.ts
│   ├── vitest.config.ts
│   ├── playwright.config.ts
│   ├── .eslintrc.cjs
│   ├── Dockerfile
│   └── src/
│       ├── main.ts
│       ├── App.vue
│       ├── config.ts                 # APP_CONFIG 唯一配置源（支持动态 Server URL）
│       ├── api/                      # Axios 封装与各模块 REST 接口
│       ├── ws/                       # WebSocket 客户端、心跳、重连、ACK 队列
│       ├── crypto/                   # CryptoProvider 抽象 + Signal 协议 + AES-GCM
│       ├── db/                       # Dexie.js IndexedDB 表定义与 DAO
│       ├── store/                    # Vuex 状态管理
│       ├── router/                   # Vue Router
│       ├── composables/              # 组合式逻辑（阅后即焚定时器、防窥锁等）
│       ├── components/               # 极简 UI 组件
│       ├── views/                    # LoginView / ChatView / SettingsView
│       ├── model/                    # 前端领域模型
│       ├── types/                    # TypeScript 类型定义
│       ├── styles/                   # Less 主题变量（深/浅色模式）
│       └── utils/logger.ts           # 统一日志工具（禁止 console.*）
└── deploy/
    ├── docker-compose.yml            # mysql + redis + minio + chat_project + chat_front(nginx)
    └── .env.example
```

---

## 2. 服务端零明文数据库设计（MySQL 8）

> **红线**：服务端任何表均**不得**包含消息明文字段、文件明文或用户私钥；所有 DB 读写必须经过 `src/dao/` 或 `src/dao/wsdao/`。

### 2.1 `users`（用户表）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | `BIGINT UNSIGNED` | PK, 自增 |
| `username` | `VARCHAR(32)` | UNIQUE, NOT NULL |
| `password_hash` | `VARCHAR(255)` | NOT NULL (bcrypt) |
| `nickname` | `VARCHAR(64)` | NOT NULL |
| `avatar_url` | `VARCHAR(255)` | 默认空 |
| `bio` | `VARCHAR(160)` | 默认空 |
| `hide_online` | `BOOLEAN` | 默认 `false` |
| `hide_read_receipt` | `BOOLEAN` | 默认 `false` |
| `created_at` | `DATETIME` | NOT NULL |
| `updated_at` | `DATETIME` | NOT NULL |

### 2.2 `contacts`（联系人与拉黑关系表）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | `BIGINT UNSIGNED` | PK, 自增 |
| `user_id` | `BIGINT UNSIGNED` | NOT NULL, 联合唯一 `(user_id, peer_id)` |
| `peer_id` | `BIGINT UNSIGNED` | NOT NULL |
| `status` | `TINYINT` | `1=正常联系人`, `2=已拉黑` |
| `created_at` | `DATETIME` | NOT NULL |

### 2.3 `device_keys`（用户长期公钥与签名预密钥表）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `user_id` | `BIGINT UNSIGNED` | PK（V1.0 单设备模型） |
| `registration_id` | `INT UNSIGNED` | NOT NULL |
| `identity_pub_key` | `TEXT` | Base64 编码的身份公钥 |
| `signed_prekey_id` | `INT UNSIGNED` | NOT NULL |
| `signed_prekey_pub` | `TEXT` | Base64 编码的签名预密钥公钥 |
| `signed_prekey_sig` | `TEXT` | Base64 编码的签名 |
| `updated_at` | `DATETIME` | NOT NULL |

### 2.4 `one_time_prekeys`（一次性预密钥表，X3DH 用）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | `BIGINT UNSIGNED` | PK, 自增 |
| `user_id` | `BIGINT UNSIGNED` | INDEX, NOT NULL |
| `key_id` | `INT UNSIGNED` | 联合唯一 `(user_id, key_id)` |
| `public_key` | `TEXT` | Base64 编码的一次性公钥 |
| `created_at` | `DATETIME` | NOT NULL（事务内拉取一次后立即物理删除） |

### 2.5 `offline_messages`（离线密文暂存队列表）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | `BIGINT UNSIGNED` | PK, 自增 |
| `server_msg_id` | `VARCHAR(36)` | UNIQUE (UUIDv7) |
| `client_msg_id` | `VARCHAR(36)` | NOT NULL（幂等去重） |
| `sender_id` | `BIGINT UNSIGNED` | NOT NULL |
| `receiver_id` | `BIGINT UNSIGNED` | INDEX, NOT NULL |
| `envelope_type` | `TINYINT` | `1=PreKeySignalMessage`, `2=SignalMessage`, `3=ControlEvent(撤回/已读/定时变更)` |
| `ciphertext` | `MEDIUMTEXT` | Base64 密文信封（服务端不可解） |
| `created_at` | `DATETIME` | NOT NULL（接收方 ACK 后**立即物理删除**；cron 定期清理超 30 天未取记录） |

### 2.6 `media_objects`（加密媒体对象索引表）
| 字段 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | `BIGINT UNSIGNED` | PK, 自增 |
| `object_key` | `VARCHAR(128)` | UNIQUE（MinIO 中的随机 UUID 路径） |
| `uploader_id` | `BIGINT UNSIGNED` | NOT NULL |
| `size_bytes` | `BIGINT UNSIGNED` | NOT NULL |
| `expires_at` | `DATETIME` | INDEX（默认 7 天后由 cron 任务从 MinIO 物理删除） |
| `created_at` | `DATETIME` | NOT NULL |

---

## 3. 前端本地数据库设计（IndexedDB / Dexie.js）

所有解密后的聊天记录与私钥**仅存在客户端本地 IndexedDB**：

- `identity`: 存储本机 `registrationId`、`identityKeyPair`、`signedPreKey`、`oneTimePreKeys`
- `signal_sessions`: 存储每个 `peerId` 对应的 Double Ratchet 会话状态
- `conversations`: `peerId(PK), peerUsername, peerNickname, peerAvatar, lastMsgPreview, lastMsgAt, unreadCount, pinned, muted, burnTtlSeconds`
- `messages`: `id(clientMsgId PK), serverMsgId, peerId(INDEX), senderId, direction, contentType(text|image|file|system), plaintextPayload, status(sending|sent|delivered|read|revoked), replyToId, burnTtlSeconds, burnAt(INDEX), isViewOnce, viewOnceConsumed, createdAt(INDEX)`

---

## 4. 核心 API 与 WebSocket 通信契约

### 4.1 REST API（前缀 `/api/v1`）
- `GET /health` — 服务器连通性探测（加入 `jwt.whitelist`）
- `POST /auth/register` — 注册账号（加入 `jwt.whitelist`）
- `POST /auth/login` — 登录获取 Access/Refresh Token（加入 `jwt.whitelist`）
- `POST /auth/refresh` — 刷新 Token（加入 `jwt.whitelist`）
- `POST /auth/change-password` — 修改密码
- `GET /users/me` / `PATCH /users/me` — 获取/更新个人资料与隐私开关
- `GET /users/search?username=xxx` — 精确用户名搜索
- `GET /contacts` / `POST /contacts` / `PATCH /contacts/:peer_id` / `DELETE /contacts/:peer_id` — 联系人增删与拉黑
- `PUT /keys/bundle` — 上传/补充公钥包
- `GET /keys/bundle/:user_id` — 事务内拉取对方公钥包并原子消耗 1 个 OneTimePreKey
- `GET /keys/prekey-count` — 查询本机剩余 OneTimePreKey 数量
- `POST /media/presign-upload` — 获取加密文件直传 MinIO 预签名 URL
- `GET /media/presign-download/:object_key` — 获取密文下载预签名 URL

### 4.2 WebSocket 协议（`/ws?token=<JWT>`）

所有帧统一采用 JSON 信封：
```json
{
  "type": "msg.send",
  "req_id": "uuid-v4",
  "payload": { ... }
}
```

| 事件类型 | 方向 | Payload 核心字段 | 行为说明 |
| :--- | :--- | :--- | :--- |
| `ping` / `pong` | 双向 | `{ "ts": 1700000000 }` | 30 秒心跳保活 |
| `msg.send` | C → S | `{ "client_msg_id", "to_user_id", "envelope_type", "ciphertext" }` | 通过 `wsdao` 校验未拉黑后转发；不在线写入 `offline_messages` |
| `msg.deliver` | S → C | `{ "server_msg_id", "client_msg_id", "from_user_id", "envelope_type", "ciphertext", "created_at" }` | 推送密文给接收方 |
| `msg.ack` | 双向 | `{ "server_msg_id", "client_msg_id", "ack_type": "server_received" \| "client_delivered" }` | 收到 `client_delivered` 后通过 `wsdao` 物理删除离线记录并通知发送方 |
| `msg.read` | 双向 | `{ "peer_id", "up_to_msg_id", "read_at" }` | 通知发送方已读，并触发双方阅后即焚倒计时 |
| `msg.revoke` | 双向 | `{ "peer_id", "target_client_msg_id" }` | 双向撤回，通知对方从本地 DB 物理删除 |
| `typing` | 双向 | `{ "peer_id", "is_typing": true }` | 仅在线转发，不落库 |

---

## 5. E2EE、阅后即焚与安全边界说明

### 5.1 消息明文内部结构（加密前 JSON）
```json
{
  "v": 1,
  "type": "text",
  "text": "Hello",
  "reply_to": null,
  "burn_ttl": 60,
  "view_once": false,
  "media": {
    "object_key": "uuid",
    "file_key_b64": "...",
    "iv_b64": "...",
    "sha256": "...",
    "mime": "image/webp",
    "name": "photo.webp",
    "size": 102400
  }
}
```

### 5.2 阅后即焚状态机
1. 发送方发出 `burn_ttl > 0` 的消息。
2. 接收方打开会话阅读该消息后：
   - 接收方本地立即设置 `burnAt = now + burn_ttl`，并发送 `msg.read`。
   - 发送方收到 `msg.read` 后，本地立即设置 `burnAt = now + burn_ttl`。
3. 客户端 `composables/useBurnTimer.ts` 每秒检查 `messages.where('burnAt').belowOrEqual(now)`，到期立即执行：
   - 从 Vuex 内存移除；
   - 从 IndexedDB 物理删除（同时 `URL.revokeObjectURL` 清理本地媒体内存）。

### 5.3 安全边界声明（写进开源 README）
- **防什么**：防服务端窃听/数据库泄露、防网络中间人窃听（配合安全码核验）、防历史密文事后批量解密（前向保密）、防对象存储明文泄露。
- **不防什么**：无法防终端设备本身被木马控制、无法防对方系统截屏或外部设备拍照。
