# 版本迭代管理中心 (Iterations)

本目录用于统一管理项目的版本演进、需求规格（PRD）、技术协议与交给 **Antigravity（反重力）** 的逐模块开发指令。整体架构与工程纪律 1:1 延续 `BestProject`（`poker_project` + `poker_front`）框架，权威工程规范见根目录 [`AGENTS.md`](../AGENTS.md)。

## 核心开发原则（Spec-First）

1. **文档先行，代码随后**：每个版本在动手写代码前，必须先冻结 PRD、协议与接口契约。
2. **逐模块交付，严禁一把梭**：每次只让 Antigravity 完成 1 个模块，跑通后端 `go vet`/`go test -v`、前端 `typecheck`/`lint:check`/`test:unit` 及零 `console.*` 门禁后再进入下一模块。
3. **三条不可违背的工程红线**：
   - **服务端零知识**：MySQL、Redis、MinIO 和日志中严禁出现任何消息明文、文件明文或用户私钥。
   - **密码学零自研**：禁止手写加密协议，必须使用经过审计的成熟标准协议库（Signal Protocol + WebCrypto AES-256-GCM）。
   - **DB 操作走 DAO + 事务封装**：严禁在 `theWebsocket/` 处理器里直接操作 `global.DB`。

## 版本规划总览

| 版本 | 状态 | 核心目标 | 目录 |
| :--- | :--- | :--- | :--- |
| **V1.0** | 规划已冻结，待开发 | 极简 1v1 真端对端加密（E2EE）+ 阅后即焚 + 加密媒体 + 一键 Docker 自托管（Web/PWA） | [`v1.0/`](./v1.0/) |
| **V1.1** | 待规划 | 本地全文搜索、消息编辑、语音条、离线推送优化、PWA 移动端体验打磨 | 预留 |
| **V2.0** | 待规划 | 加密群聊（Sender Keys / MLS）、多设备扫码同步、Capacitor 移动端打包 | 预留 |

## 使用流程（配合 Antigravity）

1. 将根目录 `AGENTS.md` 与当前版本的 `01-PRD.md`、`02-ARCHITECTURE-AND-PROTOCOL.md` 作为项目上下文提供给 Antigravity。
2. 打开 `03-ANTIGRAVITY-PROMPTS.md`，严格按 **模块 1 → 模块 7** 的顺序，每次复制 1 个模块的指令交给 Antigravity 生成代码。
3. 每个模块完成后，对照文末的 **验收标准（DoD）** 检查代码、测试与日志规范，全部通过后再继续下一个模块。
