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
| **V1.0** | 7/7 模块已落盘 | 极简 1v1 真端对端加密（E2EE）+ 阅后即焚 + 加密媒体 + 一键 Docker 自托管（Web/PWA） | [`v1.0/`](./v1.0/) |
| **V1.0.1** | 已落盘（含热修补丁） | Telegram 级极简 UI 重构、阅后即焚（默认 3s + 8 档 + 离线可靠销毁）、后端消息可靠性与安全修复 | [`v1.0/04-V1.0.1-FIXES-AND-UI-POLISH.md`](./v1.0/04-V1.0.1-FIXES-AND-UI-POLISH.md) |
| **V1.1** | 已落盘（待 V1.2 首模块修 2 处回归） | V1.0.1 遗留收口、本地零知识全文搜索、端对端加密消息编辑、加密语音条、隐私桌面通知与 PWA 打磨 | [`v1.1/01-V1.1-FEATURES-AND-POLISH.md`](./v1.1/01-V1.1-FEATURES-AND-POLISH.md) |
| **V1.2** | 已落盘（6/6 模块，待 V1.3 收口 3 处 UI 体验） | V1.1 缺陷修复（`edit_target_id` 透传、草稿隔离）、E2EE 表情回应、日期分隔与分页跳转、会话本地媒体库、多选与媒体转发、`ChatWindow` 解耦 | [`v1.2/01-V1.2-FIXES-AND-EXPERIENCE.md`](./v1.2/01-V1.2-FIXES-AND-EXPERIENCE.md) |
| **V1.3** | 已落盘（Stage A + Stage B 全量完成） | 3 项 UI 缺陷修复、右键真实密文检视、可开关加解密与焚毁动效、已核验盾牌、收藏夹、回底按钮、发图预览配文、语音倍速、安全链接/代码渲染、加密历史备份 | [`v1.3/01-V1.3-POLISH-TRUST-AND-EXPERIENCE.md`](./v1.3/01-V1.3-POLISH-TRUST-AND-EXPERIENCE.md) |
| **V1.3.1** | 已落盘（3 项审查收口修复完成） | 修复发消息动画密文源滞后、统一 Store 50 条分页窗口刷新、单条本地删除同步释放 ObjectURL 与侧栏预览 | [`v1.3/02-V1.3.1-AUDIT-POLISH.md`](./v1.3/02-V1.3.1-AUDIT-POLISH.md) |
| **V1.4** | 已落盘（4/4 阶段全量完成） | 旗舰级视觉美学精雕与气泡分组、头像本地裁切真上传与全站渲染、本地 PIN 锁屏与切后台防窥、安全体检卡、好友申请审批流、E2EE 消息置顶、桌面快捷键、Vite 拆包与移动端 PWA 收口 | [`v1.4/01-V1.4-SECURITY-SOCIAL-AESTHETICS.md`](./v1.4/01-V1.4-SECURITY-SOCIAL-AESTHETICS.md) |
| **V1.5** | 已落盘（4/4 阶段全量完成） | 1v1 真端对端加密语音/视频通话（WebRTC DTLS-SRTP + Signal 加密信令 + STUN/TURN + 画中画通话 UI）与 Android 原生 App 打包（Capacitor 工程、WebView 权限桥接与 APK 构建流水线） | [`v1.5/01-V1.5-WEBRTC-CALLS-AND-ANDROID-CAPACITOR.md`](./v1.5/01-V1.5-WEBRTC-CALLS-AND-ANDROID-CAPACITOR.md) |
| **V1.5.1** | 已落盘（3/3 阶段全量完成） | V1.5 视觉与安全质感统一精修：重绘通话浮层/来电卡/PiP 胶囊去除霓虹与糖果渐变、顶栏入口分组、登录页引导收敛、重绘 Android 极简深空安全启动图标与启动页 | [`v1.5/02-V1.5.1-VISUAL-SECURITY-POLISH.md`](./v1.5/02-V1.5.1-VISUAL-SECURITY-POLISH.md) |
| **V1.5.2** | 已落盘（5/5 阶段全量完成，含 audit 收口） | 全量 22 项深度审计缺陷清零（4 P0 + 10 P1 + 8 P2）：修复通话单例覆盖、安全码抽屉空白、Signal 密钥自愈与离线死循环、Android 混合内容拦截、错误显性化、会话清理与后端安全/迁移对齐 | [`v1.5/03-V1.5.2-CRITICAL-BUGFIXES.md`](./v1.5/03-V1.5.2-CRITICAL-BUGFIXES.md) |
| **V1.5.3** | 已落盘（4/4 阶段全量完成） | 全站界面美化、动效系统与交互细节精雕：全局动效令牌与无障碍降级、路由/主题平滑过渡、锁屏输错抖动、移动端原生推入导航、对方正在输入气泡、录音动态声波、抽屉骨架屏与灯箱双击缩放 | [`v1.5/04-V1.5.3-UI-ANIMATION-AND-EXPERIENCE-POLISH.md`](./v1.5/04-V1.5.3-UI-ANIMATION-AND-EXPERIENCE-POLISH.md) |
| **V1.5.4** | 已落盘（5/5 阶段全量完成） | E2EE 解密失败根因修复（全量上传原子清理旧 OTPK、Safety Number 只读拉取、线上脏 OTPK 一次性自愈同步、手动重置加密会话）+ 全界面响应式与细节收口（移动端弹窗滚动/宽度收敛、媒体气泡窄屏防溢出与微交互、弹窗控件触感、单测路由警告清理） | [`v1.5/05-V1.5.4-E2EE-DECRYPT-FIX-AND-UI-POLISH.md`](./v1.5/05-V1.5.4-E2EE-DECRYPT-FIX-AND-UI-POLISH.md) |
| **V1.5.5** | 已落盘（8/8 阶段全量完成） | 三大高危交互 Bug 根治（已读回执可见性/锁屏守卫、输入框中文 IME 回车误发与残留重发、悬停表情栏左右写反裁切出屏）+ 全站框体与旗舰 UI 重塑（弹窗/确认框/输入框边框清晰化与暗色 Alert 适配、底部渐变托底、吸顶日期条、侧栏消除右侧留白+在线/输入中/总未读、转发搜索与灯箱窄屏防溢出） | [`v1.5/06-V1.5.5-READ-RECEIPT-FIX-AND-UI-ELEVATION.md`](./v1.5/06-V1.5.5-READ-RECEIPT-FIX-AND-UI-ELEVATION.md) |
| **V1.5.6** | 已落盘（3 轮原生 IM 体验精修完成：`3c4eb14`、`823cbed`、`fa40ce1`） | 820px 居中阅读列、短文本同行时间与连发降噪、无框解密大图与紧凑语音/文件/单次媒体卡、6 分类双语搜索表情面板、登录页可折叠连接胶囊、悬浮毛玻璃置顶条、锁屏实时 PIN 进度点、暗色己方气泡对比度语义 Token、60fps 纯合成动效与移动端 ≥44px 热区/无障碍收口 | `chat_front/`（增量体验精修与回归单测 `v15_6_native_craft_and_motion.spec.ts`） |
| **V1.6** | 已落盘（4/4 阶段全量完成） | 日常主力 IM 十大体验与生命周期闭环：发图默认压缩与「发送原图」开关、清空单会话记录保留好友与棘轮、好友本地零知识备注名、手动标为未读与「仅未读」筛选、三档聊天字号、气泡内加密短视频播放、二维码名片与扫码加好友、双棘轮安全弱网保序自动重发队列、换设备密钥冲突引导与级联物理注销账号、RFC 8030 + VAPID 0 字节零知识后台离线唤醒推送 | [`v1.6/01-V1.6-DAILY-IM-EXPERIENCE-AND-LIFECYCLE.md`](./v1.6/01-V1.6-DAILY-IM-EXPERIENCE-AND-LIFECYCLE.md) |
| **V1.6.1** | 已落盘（全场景交互人体工学与动效精雕） | 桌面双击气泡与触屏横向阻尼轻扫（Swipe-to-Reply）快速回复、顶栏点击头像昵称直达详情抽屉、全链路备注与语义化媒体引用摘要、无框短视频封面时间胶囊、弱网队列呼吸动效、待发视频缩略与配文聚焦、全局搜索/会话切换/转发全键盘流、灯箱放大拖拽平移、扫码激光对焦及登录/通话弹簧过渡 | `chat_front/`（回归单测 `v16_1_ux_motion_ergonomics.spec.ts`） |
| **V1.6.2** | 已落盘（媒体流互斥协调、光标表情插入与安全触感深度打磨） | 全局单流互斥音视频协调器与锁屏瞬间防漏音静音、跨组件响应式解密 URL 实时联动、语音波形指针拖拽与键盘寻址、输入区句中光标级表情插入与表情搜索全键盘选择、头像在线绿点与已核验盾牌双徽章共存及缓存零闪烁、抽屉短视频首帧缩略图与备注聚焦/Esc 收起、隐私锁 8 点位 PIN 长度实时反馈及全站复制按钮翡翠绿内联确认态 | `chat_front/`（回归单测 `v16_2_deep_ux_refinement.spec.ts`） |
| **V1.6.3** | 已落盘（前后端功能完整性与状态机逻辑加固） | 改密/销号后旧 Access Token 与 `/ws` 握手即时吊销 + 当前设备无缝轮换新版本令牌并重连 WS、拉黑联系人事务内联动驳回待审批好友申请与挂断通话、离线控制事件（`burn_read`）原地更新与并发冲突兜底、页面刷新中断的 `sending` 消息无损恢复至保序待发队列、离线启动优先渲染本地加密会话缓存并重连自愈、撤回消息跨越系统提示清理侧栏明文预览与残留密文、历史备份导入剥离未发送状态防止幽灵重发 | `chat_project/` + `chat_front/`（回归单测 `v16_3_logic_hardening_test.go`、`v16_3_logic_integrity.spec.ts`） |
| **V1.6.4** | 已落盘（iOS 原生外壳工程与 WebKit 兼容流水线） | 接入 `@capacitor/ios@6.2.4` 生成 `chat_front/ios/` Xcode 工程、`Podfile` 与 `#0b0f17` 深空安全图标/启动图；补齐 `Info.plist` 四大媒体权限声明、加密合规注释与 `NSAllowsLocalNetworking`；完善 WebKit `audio/mp4` (`.m4a`) 语音回退、全量 `<video playsinline webkit-playsinline>`、刘海/灵动岛安全区、iOS 模拟器默认 `127.0.0.1:8090` 与状态栏/生命周期桥接守卫 | [`docs/IOS-BUILD-GUIDE.md`](../docs/IOS-BUILD-GUIDE.md) + `chat_front/ios/`（回归单测 `v15_native_platform.spec.ts`） |
| **V2.0** | 待规划 | 加密群聊（Sender Keys / MLS）、多设备扫码同步、可选 Web3 防垃圾插件 | 预留 |

## 使用流程（配合 Antigravity）

1. 将根目录 `AGENTS.md` 与当前版本的 `01-PRD.md`、`02-ARCHITECTURE-AND-PROTOCOL.md` 作为项目上下文提供给 Antigravity。
2. 打开 `03-ANTIGRAVITY-PROMPTS.md`（或补丁指令 `04-V1.0.1-FIXES-AND-UI-POLISH.md`），每次复制 1 个阶段指令交给 Antigravity 生成代码。
3. 每个阶段完成后，对照文末的 **验收标准（DoD）** 检查代码、测试与日志规范，全部通过后再继续下一阶段。
