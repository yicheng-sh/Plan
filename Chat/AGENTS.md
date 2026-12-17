# AGENTS.md

本文件是本仓库（开源自托管端对端加密聊天软件）的权威工程规范，供 Antigravity / Codex 等 AI 开发代理与人类开发者共同遵守。架构与工程纪律延续自 `BestProject` 项目框架。

## 仓库边界

本项目中的所有内容（文档、代码、测试、进度与验收记录等）必须保存在本仓库目录下，不得写入项目目录之外。

## 子项目结构

| 目录 | 角色 | 技术栈 |
| :--- | :--- | :--- |
| `chat_project/` | **主后端**（Go module 名：`Chat`） | Go 1.24+, Gin, Gorilla WebSocket, GORM/MySQL 8, Redis 7, MinIO, zap, viper, cron, Prometheus |
| `chat_front/` | **用户端**（Web / PWA，预留 Capacitor 移动端打包） | Vue 3 + TypeScript + Vite + Element Plus + Axios + Vue Router + Vuex + Dexie.js + Vitest + Playwright |
| `deploy/` | **自托管一键部署** | `docker-compose.yml`, `.env.example` |
| `iterations/` | **版本迭代与规格文档** | `v1.0/`（PRD、架构协议、逐模块指令集） |

## 三条不可违背的安全与架构红线

1. **服务端零知识**：MySQL、Redis、MinIO 及任何日志中严禁出现消息明文、文件明文或用户私钥。
2. **密码学零自研**：禁止手写加密协议，E2EE 必须使用成熟 Signal Protocol 库，媒体文件必须使用浏览器原生 WebCrypto `AES-256-GCM`。
3. **DB 操作走 DAO + 事务封装**：严禁在 `theWebsocket/` 处理器里直接操作 `global.DB`，所有数据库读写必须经由 `src/dao/` 与 `src/dao/wsdao/`，复合写操作必须封装在事务内。

## 常用命令

### Go 后端（`chat_project/`）
```bash
cd chat_project
go run main.go          # 启动，监听 src/config/config.yaml 中 server.port（默认 8090）
go build ./...          # 编译检查
go vet ./...            # 静态检查
go test -v ./...        # 单元测试（必须显式报告 PASS/SKIP/FAIL 计数）
```

入口：`main.go` → `src/cmd/cmd.go::Start()`。
启动顺序：Logger（zap）→ 加载 `src/config/config.yaml`（viper）→ MySQL → Redis → MinIO → 注入 DAO/Service → `src/router/router.go::SetupRouter(...)` → cron（定时清理过期密文媒体与超期离线密文）→ HTTP 服务 + 优雅关闭。

### 用户端（`chat_front/`）
```bash
cd chat_front
npm install
npm run dev             # 开发热更新（vite）
npm run build           # 生产构建到 dist/
npm run typecheck       # vue-tsc --noEmit
npm run lint:check      # eslint --max-warnings=0
npm run test:unit       # vitest run
npm run test:e2e        # playwright test
```

## 配置入口（唯一修改点）

- **后端**：`chat_project/src/config/config.yaml` — `server` / `mysql` / `redis` / `minio` / `jwt.whitelist`（支持环境变量覆盖以适配 Docker 自托管）。
- **前端**：`chat_front/src/config.ts` — `APP_CONFIG` 是**唯一配置源**，包含默认 `http_domain` / `ws_domain` / `http_protocol` / `ws_protocol` / `timeout`，并支持用户在登录页动态覆盖 `Server URL`（持久化到 `localStorage`）。

## Go 后端分层架构（对齐 `BestProject`）

```text
main.go → src/cmd/cmd.go (启动 / 优雅关闭)
              ↓
   src/router/router.go::SetupRouter(...)
              ↓
   ┌────────────────────────────────────────────┐
   │ HTTP 路由 (src/router/http/handler.go)      │
   │ WS  路由 (src/router/theWebsocket/*.go)     │ ← 实时消息路由与状态机
   └────────────────────────────────────────────┘
              ↓
   src/api/{http_controller, websocket_controller}
              ↓
   src/service/*.go          ← 业务服务
              ↓
   src/dao/ + src/dao/wsdao/ ← 数据访问与事务封装
              ↓
   src/model/{http_model, webSocket_model, crypto_model}
```

### 关键约定
- **Go module 名为 `Chat`**，所有内部 import 形如 `Chat/src/...`。
- **全局对象**在 `src/global/global.go`：`Logger`（zap.SugaredLogger）、`DB`（*gorm.DB）、`Redis`（*redis.Client）、`MinIO`。
- **中间件**在 `src/middleware/`：`auth.go`（读取 `config.yaml` 的 `jwt.whitelist`）、`rate_limit.go`、`corsMiddleware.go`。
- **自定义校验器**：`src/theValidator/`，在 `SetupRouter` 末尾注册。
- **监控**：`src/pkg/metrics/` + Prometheus `/metrics` 端点。

## 日志规范（严格对齐 `BestProject`）

### Go 后端
- 统一使用 `global.Logger.{Infow|Warnw|Errorw}`，**禁止**在生产代码中使用 `fmt.Println` / `log.Printf`。
- 字段顺序：`module`、`op`、`err`（如有）、业务字段（snake_case，如 `user_id`、`peer_id`、`msg_id`）。**严禁把消息密文以外的任何敏感内容打进日志**。
- 日志消息保持**中文**；`defer recover()` 必须使用 `Errorw` 并附带 `recover` 字段。

### 前端（`chat_front/`）
- 统一使用 `import { logger } from '@/utils/logger'`（`chat_front/src/utils/logger.ts`）。
- 签名：`logger.{debug|info|warn|error}(module, op, msg, ctx?, err?)`，日志消息保持**中文**，`debug`/`info` 仅在 `import.meta.env.DEV` 输出。
- **禁止新增 `console.log / warn / error / debug`**，每次提交必须通过门禁：
  ```bash
  git diff -U0 -- chat_front | grep -cE '^\+.*console\.(log|warn|error|debug|info)'  # 必须为 0
  ```

## 测试与验收门禁

1. 后端任何模块提交前必须通过：`go vet ./...`、`go build ./...`、`go test -v ./...`（显式列出 PASS/SKIP/FAIL 数量，不得将 SKIP 当成通过）。
2. 前端任何模块提交前必须通过：`npm run typecheck`、`npm run lint:check`、`npm run test:unit`。
3. 涉及加解密与阅后即焚的改动，必须补充可复现的单元测试，不得仅靠手动点击页面验收。

## Git 提交与防泄露红线

1. **严禁提交任何真实凭证与本地配置**：`chat_project/src/config/config.yaml`、`deploy/.env`、`*.local`、`*.pem`、`*.key`、本地数据库文件严禁入库；仓库内仅允许提交占位模板（`config.example.yaml`、`.env.example`）。
2. **禁止 `git add .` / `git add -A`**：必须按文件显式暂存 `Chat/` 内的改动，避免误带外层仓库无关文件或 `.DS_Store`/`.idea/`。
3. **提交前必检**：`git diff --cached --name-status` 与 `git diff --cached` 必须确认零敏感密码/密钥泄漏，且未经用户明确允许**禁止自动执行 `git push`**。
