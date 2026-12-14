# V1.0 Antigravity（反重力）逐模块开发指令集（对齐 `BestProject` 框架）

> **使用方式**：
> 1. 先让 Antigravity 读取根目录 `AGENTS.md`，以及 `iterations/v1.0/01-PRD.md` 和 `iterations/v1.0/02-ARCHITECTURE-AND-PROTOCOL.md`。
> 2. 严格按 **模块 1 → 模块 7** 的顺序，每次只复制一个模块的 Prompt 给它。
> 3. 每个模块必须通过 **代码门禁 + 验收标准（DoD）** 后，再进入下一个模块。

---

## 模块 1 Prompt：项目初始化、服务器连接与账号体系

```text
请先阅读根目录 `AGENTS.md`，以及 `iterations/v1.0/01-PRD.md` 和 `iterations/v1.0/02-ARCHITECTURE-AND-PROTOCOL.md`。
本仓库严格延续 `BestProject` 的工程分层、日志规范与测试门禁。
现在开始执行【V1.0 - 模块 1：项目初始化、服务器连接与账号体系】，不要提前写后续模块功能。

一、本模块交付目标
1. 按 `02-ARCHITECTURE-AND-PROTOCOL.md` 初始化 Monorepo：
   - `chat_project/`：Go module 名为 `Chat`，采用 `main.go -> src/cmd/cmd.go -> src/router/router.go -> src/api/http_controller -> src/service -> src/dao -> src/model` 分层；初始化 `src/global/global.go`（zap Logger、GORM MySQL、go-redis、MinIO）、`src/config/config.yaml`（含 `jwt.whitelist`）、`src/middleware/`（`auth.go`、`rate_limit.go`、`corsMiddleware.go`）、`src/pkg/metrics/`（`/metrics`）。
   - `chat_front/`：Vue 3 + TypeScript + Vite + Element Plus + Axios + Vue Router + Vuex + Less + Dexie.js + Vitest + ESLint；实现唯一配置源 `src/config.ts`（`APP_CONFIG`，支持动态覆盖 `Server URL`）与统一日志工具 `src/utils/logger.ts`。
   - `deploy/docker-compose.yml` 与 `deploy/.env.example`（一键拉起 mysql、redis、minio、chat_project、chat_front）。
2. 后端实现（全部走 Controller -> Service -> DAO，日志统一用 `global.Logger.{Infow|Warnw|Errorw}`）：
   - `GET /api/v1/health`（加入 `jwt.whitelist`）
   - `POST /api/v1/auth/register`（用户名 3-32 位唯一校验 + bcrypt 密码哈希，加入 `jwt.whitelist`）
   - `POST /api/v1/auth/login`（返回 Access/Refresh JWT + Redis 登录限流，加入 `jwt.whitelist`）
   - `POST /api/v1/auth/refresh`（加入 `jwt.whitelist`）
   - `GET /api/v1/users/me`、`PATCH /api/v1/users/me`、`POST /api/v1/auth/change-password`
3. 前端实现（严禁使用 `console.*`，全部用 `logger.*`）：
   - 极简登录/注册页，顶部提供可编辑的「Server URL」输入框（支持探测 `/api/v1/health` 展示连通状态，配置持久化到 `localStorage`）。
   - 封装动态 `baseURL` 的 Axios 实例与 JWT 自动刷新拦截器。
   - 登录成功后进入占位主界面，右上角可修改昵称/简介/密码与安全退出登录。
4. 编写后端单元测试（`chat_project/test/` 或各包 `*_test.go`）：覆盖注册、重复用户名拒绝、登录、Token 鉴权与资料修改。

二、验收标准（DoD）
- `docker compose -f deploy/docker-compose.yml up --build` 可一键启动全部服务。
- 后端通过：`go vet ./...`、`go build ./...`、`go test -v ./...`（显式报告 PASS/SKIP/FAIL 计数）。
- 前端通过：`npm run typecheck`、`npm run lint:check`，且 `chat_front` 中新增 `console.*` 为 0。
- 修改 Server URL 探测、注册、登录、刷新保持登录态、修改资料、退出登录全部正常。
```

---

## 模块 2 Prompt：联系人与会话列表

```text
模块 1 已验收通过。现在执行【V1.0 - 模块 2：联系人与会话列表】，严格遵循 `AGENTS.md`、`01-PRD.md` 和 `02-ARCHITECTURE-AND-PROTOCOL.md`。

一、本模块交付目标
1. 后端实现（`http_controller -> service -> dao`）：
   - `GET /api/v1/users/search?username=xxx`（严格精确匹配，禁止模糊列表枚举）
   - `GET /api/v1/contacts`
   - `POST /api/v1/contacts`（添加联系人，幂等处理）
   - `PATCH /api/v1/contacts/:peer_id`（拉黑 / 解除拉黑）
   - `DELETE /api/v1/contacts/:peer_id`（移除联系人）
2. 前端实现（`chat_front/`，极简风格，使用 Element Plus + Less）：
   - 搭建响应式两栏骨架（桌面端左侧 300px 会话栏 + 右侧聊天占位区；移动端 <768px 单栏切换）。
   - 实现左侧「添加联系人」搜索弹窗与联系人管理。
   - 使用 Dexie.js 初始化本地 `conversations` 表，支持置顶/取消置顶、静音/取消静音、删除本地会话、拉黑/解除拉黑。
   - 会话列表按「置顶优先 + 最新消息时间倒序」排序，带未读红点计数。
3. 编写后端单元测试：覆盖精确搜索、添加好友、幂等、拉黑与解除拉黑。

二、验收标准（DoD）
- 两个账号可互搜精确用户名并添加，拉黑状态正确持久化；置顶/静音/删除本地会话刷新不丢失。
- 后端 `go vet ./...`、`go test -v ./...` 全绿；前端 `npm run typecheck`、`npm run lint:check` 全绿且新增 `console.*` 为 0。
```

---

## 模块 3 Prompt：1v1 核心聊天体验（WebSocket + 离线队列）

```text
模块 2 已验收通过。现在执行【V1.0 - 模块 3：1v1 核心聊天体验】，严格遵循 `AGENTS.md` 的分层约束（WS 层的 DB 操作必须全部走 `src/dao/wsdao/`，禁止直接操作 `global.DB`）。
本阶段先跑通可靠的实时与离线通信链路，在 `chat_front/src/crypto/` 下定义 `CryptoProvider` 接口（encrypt / decrypt），本模块先用明文 JSON 透传实现，待模块 4 无缝替换为真 E2EE。

一、本模块交付目标
1. 后端实现（`src/router/theWebsocket/` + `src/api/websocket_controller/` + `src/service/websocket_service.go` + `src/dao/wsdao/`）：
   - WebSocket 网关（`/ws?token=JWT`）：连接池 Hub、30 秒心跳保活、Redis 在线状态（遵守 `hide_online`）、`defer recover()` 使用 `global.Logger.Errorw` 记录。
   - `msg.send`：通过 `wsdao` 校验未拉黑后转发；接收方在线推 `msg.deliver`，离线写入 `offline_messages`。
   - 上线补偿：连上 WS 时按 `created_at` 顺序推送全部离线消息；收到 `msg.ack (client_delivered)` 后通过 `wsdao` 事务物理删除对应离线记录并回推发送方送达状态。
   - 转发 `msg.read`（遵守 `hide_read_receipt`）、`msg.revoke`（无时间限制双向撤回）和 `typing`。
   - cron 注册后台任务：定期清理超过 30 天未拉取的 `offline_messages`。
2. 前端实现（`chat_front/`）：
   - `src/ws/` 封装 WS 客户端（指数退避重连、心跳、发送超时与手动重发）。
   - 完整 1v1 聊天窗口：实时文本收发、Emoji 选择器、Shift+Enter 换行、发送中/已送达/已读状态、正在输入中提示。
   - 消息交互菜单：引用回复（点击跳转原消息）、复制、转发、本地删除、双向撤回。
   - 所有消息通过 Dexie.js 持久化到本地 `messages` 表。
3. 编写后端单元测试：覆盖在线转发、离线入库、上线拉取、ACK 后物理删除、拉黑拦截与双向撤回。

二、验收标准（DoD）
- 双窗口互发消息实时送达；一方关闭页面后，另一方发 5 条消息，重连后 5 条按序完整到达，且 MySQL `offline_messages` 表随后清空。
- 双向撤回、引用回复、已读回执、正在输入中正常。
- 后端 `go vet ./...`、`go test -v ./...` 全绿；前端 `npm run typecheck`、`npm run lint:check`、`npm run test:unit` 全绿且新增 `console.*` 为 0。
```

---

## 模块 4 Prompt：端对端加密（E2EE）与密钥安全

```text
模块 3 已验收通过。现在执行【V1.0 - 模块 4：端对端加密与密钥安全】。
严格遵守 `AGENTS.md` 安全红线：严禁手写加密协议，必须集成标准 Signal Protocol 库（如 `@privacyresearch/libsignal-protocol-typescript` 或 WASM 版 `vodozemac`）+ WebCrypto API；服务端只存公钥，永不接触明文与私钥。

一、本模块交付目标
1. 后端实现（`http_controller -> key_service -> key_dao`）：
   - `PUT /api/v1/keys/bundle`（事务内保存/更新 `device_keys` 并批量写入 `one_time_prekeys`）
   - `GET /api/v1/keys/bundle/:user_id`（事务内 `SELECT ... FOR UPDATE` 读取并原子物理删除 1 个 `one_time_prekeys`）
   - `GET /api/v1/keys/prekey-count`（返回剩余一次性预密钥数量）
2. 前端实现（`chat_front/src/crypto/`）：
   - 用真实 `SignalCryptoProvider` 替换模块 3 的透传实现。
   - 首次注册/登录在本地生成 Identity KeyPair、Signed PreKey 和 50 个 One-Time PreKeys，私钥仅存 IndexedDB `identity` 表，公钥上传服务端；登录后余量 < 10 时静默补充。
   - 首次发消息自动拉取对方公钥包完成 X3DH 握手，后续消息全走 Double Ratchet 加密为 `ciphertext`。
   - 会话详情抽屉展示双方「安全码（Safety Number）」（60 位数字 + `qrcode` 生成二维码）；对方身份公钥变更时在聊天区插入醒目系统警告。
   - 设置页实现「加密密钥备份导出/导入」：用户输入口令，通过 WebCrypto PBKDF2 + AES-GCM 加密导出本地密钥与会话 JSON，并支持导入恢复。
3. 编写后端并发消耗 OneTimePreKey 单元测试 + 前端 Vitest 加解密/篡改拒绝单元测试。

二、验收标准（DoD）
- DevTools 抓包 WS 帧及直查 MySQL `offline_messages` 表，**全部为不可读 Base64 密文，零明文泄漏**。
- 篡改密文任意字节，接收方解密安全失败并记录 `logger.warn`，页面不崩溃。
- 双方安全码一致；清空浏览器缓存后导入备份文件可恢复通信。
- 前后端全部门禁（`go vet`、`go test -v`、`typecheck`、`lint:check`、`test:unit`、零 `console.*`）全绿。
```

---

## 模块 5 Prompt：阅后即焚与隐私防窥

```text
模块 4 已验收通过。现在执行【V1.0 - 模块 5：阅后即焚与隐私防窥】。

一、本模块交付目标
1. 会话级定时销毁（`chat_front/src/composables/useBurnTimer.ts`）：
   - 会话顶部栏增加「阅后即焚」图标与时长选择（关闭 / 5 秒 / 1 分钟 / 1 小时 / 24 小时）。
   - 修改时长时通过 E2EE 发送 `burn_timer_update` 控制消息，双方同步生效并插入系统提示。
   - 带 `burn_ttl > 0` 的消息以「对方已读（`msg.read`）」为起点触发双方倒计时，气泡旁展示极简剩余时间。
   - 定时器每秒扫描到期消息，到期后立即从 Vuex 内存与 IndexedDB 中物理删除（刷新页面不可恢复）。
2. 客户端隐私防窥：
   - 设置页支持开启「本地应用密码锁」（4-8 位密码，加盐哈希存本地，支持 1/5/15 分钟无操作自动锁定与手动一键锁屏）。
   - 设置页支持开启「切出窗口自动模糊」（监听 `visibilitychange` / `blur` 对界面施加高斯模糊遮罩）。
3. 编写前端 Vitest 单元测试：验证已读触发倒计时、到期物理销毁与锁屏逻辑。

二、验收标准（DoD）
- 设为 5 秒阅后即焚后发消息，对方未读时不销毁；对方已读 5 秒后双方界面与 IndexedDB 彻底清除，刷新不可恢复。
- 应用密码锁与切后台模糊正常；所有前后端门禁全绿。
```

---

## 模块 6 Prompt：加密媒体与文件传输（含单次查看图片）

```text
模块 5 已验收通过。现在执行【V1.0 - 模块 6：加密媒体与文件传输】。
严格遵守红线：所有图片与文件必须在客户端用 WebCrypto AES-256-GCM 加密后再直传 MinIO，服务端与对象存储严禁接触明文。

一、本模块交付目标
1. 后端实现（`media_controller -> media_service -> media_dao` + `cron`）：
   - `POST /api/v1/media/presign-upload`（校验文件大小 ≤ 50MB，生成随机 UUID `object_key`，写入 `media_objects` 并返回上传预签名 URL）
   - `GET /api/v1/media/presign-download/:object_key`（鉴权后返回下载预签名 URL）
   - 在 `src/cmd/cmd.go` 的 cron 中注册每小时清理任务：物理删除 MinIO 中超过 `expires_at`（默认 7 天）的密文对象并清理表记录。
2. 前端实现（`chat_front/src/crypto/mediaCrypto.ts`）：
   - 支持选择/拖拽/粘贴发送图片与通用文件（≤ 50MB），带上传/下载进度条。
   - 客户端生成随机 256 位 `fileKey` 和 `IV`，AES-256-GCM 加密后直传 MinIO，将 `object_key`、`fileKey`、`IV`、`sha256`、文件名与大小打包进 E2EE 信封发送。
   - 接收方下载密文后校验 SHA-256，本地解密生成临时 `ObjectURL` 渲染（图片支持灯箱缩放与保存，文件支持下载）。
   - 实现「单次查看图片」：勾选发送后，接收方点击查看一次，关闭灯箱立即 `URL.revokeObjectURL` 并从 IndexedDB 销毁密钥与记录，气泡标记为「已查看并销毁」。
3. 编写前端 Vitest 单元测试：覆盖 AES-GCM 文件加解密与 SHA-256 篡改检测。

二、验收标准（DoD）
- 登录 MinIO 控制台下载上传对象，确认无法作为原图片/文件打开（纯密文）。
- 接收方可正常解密预览/下载；单次查看图片关闭后无法再次打开，刷新页面仍显示已销毁。
- 前后端全部门禁全绿。
```

---

## 模块 7 Prompt：极简 UI 终审、多语言与开源发布打磨

```text
模块 6 已验收通过。现在执行【V1.0 - 模块 7：极简 UI 打磨、多语言与开源发布准备】。

一、本模块交付目标
1. 视觉与交互打磨：
   - 基于 Less 变量统一深色 / 浅色 / 跟随系统三态配色（极致克制，对标 Telegram/WhatsApp，无冗余阴影与花哨装饰）。
   - 接入 `vue-i18n`，支持简体中文与 English 一键切换（覆盖全部界面、弹窗、错误提示）。
   - 补齐移动端（<768px）PWA `manifest.json` 与单栏流畅返回交互。
2. 本地数据管理：
   - 设置页展示当前 IndexedDB 占用估算，提供「一键清空本地聊天记录与媒体缓存」（二次确认）。
3. 开源发布文档与 E2E 验证：
   - 根目录生成高质量英文 `README.md` 与中文 `README.zh-CN.md`，包含：项目定位、Mermaid 架构图、3 分钟 Docker 一键自托管指南、环境变量表、加密原理与**坦诚的安全边界说明（防什么、不防什么）**。
   - 添加 `LICENSE`（AGPLv3）。
   - 使用 Playwright 补充 1 条核心端到端冒烟测试（双人注册 → 互加好友 → 加密聊天 → 阅后即焚）。

二、验收标准（DoD）
- 深浅色与中英文切换无错位、无硬编码遗漏文案。
- 全新环境按根目录 `README.md` 执行 `docker compose -f deploy/docker-compose.yml up -d`，3 分钟内完整跑通双人注册 → 加密聊天 → 阅后即焚 → 加密传图。
- 后端 `go vet`/`go test -v`、前端 `typecheck`/`lint:check`/`test:unit`/`test:e2e` 及零 `console.*` 门禁全部通过。
```
