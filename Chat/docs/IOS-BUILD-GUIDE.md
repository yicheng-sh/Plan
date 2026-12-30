# CipherChat iOS 原生打包、真机调试与 App Store 提审指南（Capacitor 6）

本指南说明如何在 macOS 开发机上完成 `Chat/chat_front/ios/` 原生工程的依赖安装、模拟器调试、免费 Apple ID 真机签名以及 TestFlight / 海外 App Store 提审交付。

---

## 1. 环境前置要求与首次初始化

| 组件 | 推荐版本 | 检查命令 |
| :--- | :--- | :--- |
| **Node.js** | 20 LTS+ | `node -v` |
| **Xcode** | **Xcode 15 / 16+**（需从 Mac App Store 安装完整版，而非仅 Command Line Tools） | `xcodebuild -version` |
| **CocoaPods** | **1.14+**（用于安装 Capacitor 6 原生插件 Pod 依赖） | `pod --version` |

### 1.1 macOS 安装 Xcode 与 CocoaPods
```bash
# 1. 从 App Store 安装完 Xcode.app 后，切换系统开发者目录并接受许可协议
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license accept
sudo xcodebuild -runFirstLaunch

# 2. 使用 Homebrew 安装 CocoaPods（推荐，避免污染系统自带 Ruby）
brew install cocoapods
pod --version
```

### 1.2 首次同步 Web 产物与安装 iOS Pods
仓库内已生成完整的 `Chat/chat_front/ios/` 工程、`Info.plist` 权限与 `#0b0f17` 暗色启动资产。安装好 Xcode 与 CocoaPods 后，执行以下命令即可一键生成 `Pods/` 与 `.xcworkspace`：

```bash
cd Chat/chat_front

# 构建前端 dist/ 并同步至 ios/（自动触发 pod install）
npm run cap:sync:ios

# 若需同时同步 Android 与 iOS 双端
npm run cap:sync:all
```

> **提示**：若网络环境拉取 CocoaPods 索引较慢，也可手动进入 `Chat/chat_front/ios/App` 执行 `pod install`。所有 Capacitor 插件均通过本地 `../../node_modules/@capacitor/*` 路径链接，无需额外下载第三方闭源二进制。

---

## 2. iOS 模拟器运行与本地后端联调

```bash
cd Chat/chat_front

# 在 Xcode 中打开 iOS 工作区（注意：必须打开 App.xcworkspace，切勿直接打开 App.xcodeproj）
npm run cap:open:ios
```

1. 在 Xcode 顶部设备栏选择任意 iPhone 模拟器（如 **iPhone 16 Pro**），点击 **Run (`⌘R`)**。
2. **服务器地址填写说明**：
   - **iOS 模拟器**：与宿主机 Mac 共享本地回环网络。若 Go 后端运行在本机 `8090` 端口，登录页会自动默认预填 `http://127.0.0.1:8090`，点击「检测连通性」即可直连（切勿填写 Android 模拟器专用的 `10.0.2.2`）。
   - **同一 Wi-Fi 下的 iPhone 真机**：填写开发机局域网 IP（如 `http://192.168.1.50:8090`）或已配置 TLS 证书的自托管域名（如 `https://chat.example.com`）。

---

## 3. 免费个人 Apple ID 真机调试（7 天签名）

无需付费开发者账号即可将 CipherChat 安装至自己的 iPhone 真机测试端对端加密通话、扫码与相册加密收发：

1. 打开 Xcode → **Settings (`⌘,`)** → **Accounts** → 点击左下角 `+` 登录你的个人 Apple ID。
2. 在左侧工程树点击顶层 **`App`** → 选择 Targets 下的 **`App`** → 切换到 **Signing & Capabilities** 标签页。
3. 勾选 **Automatically manage signing**：
   - **Team**：选择你的 `Personal Team`。
   - **Bundle Identifier**：免费签名要求全局唯一，请将默认 `com.cipherchat.app` 临时改为个人专属后缀（例如 `com.yourname.cipherchat`，调试完毕后勿提交私人签名改动）。
4. 用数据线连接 iPhone（iOS 16+ 需在手机「设置 → 隐私与安全性 → 开发者模式」中开启开发者模式并重启）。
5. 在 Xcode 顶部选择你的真机，点击 **Run (`⌘R`)**。
6. 首次安装后，在 iPhone 打开 **设置 → 通用 → VPN 与设备管理**，点击你的 Apple ID 开发者证书并选择 **信任**，即可正常打开 CipherChat。

> **注意**：免费 Personal Team 签名的真机应用有效期为 7 天，到期后重新连线执行一次 `⌘R` 即可续期，本地 IndexedDB 中的身份密钥与聊天记录只要不卸载 App 均会保留（建议提前导出加密密钥备份）。

---

## 4. \$99 Apple Developer Program — TestFlight 与海外 App Store 提审

使用正式付费开发者账号发布 TestFlight 内测或上架海外 App Store 的标准流程：

### 4.1 正式构建（Archive）前检查
1. 确认生产自托管节点已部署有效的 **HTTPS + WSS** 证书（公网连接严禁使用明文 HTTP）。
2. 执行 `cd Chat/chat_front && npm run cap:sync:ios` 确保最新前端产物已写入 `ios/App/App/public/`。
3. 在 Xcode 中选中 **Any iOS Device (arm64)**，确认 `Signing & Capabilities` 已绑定你的正式 Apple Developer Team 与 App Store Connect 中注册的 Bundle ID，并按需递增 **Version (`MARKETING_VERSION`)** 与 **Build (`CURRENT_PROJECT_VERSION`)**。
4. 点击菜单 **Product → Archive**，归档完成后在 Organizer 窗口点击 **Distribute App → TestFlight & App Store** 上传至 App Store Connect。

### 4.2 App Store 审核与合规关键注意事项（必读）

1. **账号注销合规（App Store Review Guideline 5.1.1(v)）**
   - Apple 强制要求所有支持注册账号的 App 必须在应用内提供可直接触发的永久销号入口。
   - CipherChat 已完整内置该能力：**左侧顶部菜单 / 个人资料弹窗 →「永久注销账号」**（验证当前密码后调用 `DELETE /api/v1/users/me`，服务端事务级联物理销毁账号、公钥包、好友关系、离线队列及 MinIO 密文对象，客户端同步销毁本地 IndexedDB）。
   - **提审建议**：在 App Store Connect「App 审核信息 → 备注（Notes）」中明确写明测试服务器地址、2 个测试账号密码，以及账号注销入口路径，可大幅缩短审核时间。

2. **加密出口合规申报（Export Compliance / `ITSAppUsesNonExemptEncryption`）**
   - `ios/App/App/Info.plist` 已预设 `<key>ITSAppUsesNonExemptEncryption</key><false/>` 并附详细注释。
   - CipherChat 仅使用公开发布的标准加密协议与操作系统原生密码学接口（Signal X3DH / Double Ratchet、WebKit WebCrypto `AES-256-GCM` / `PBKDF2-SHA256`、WebRTC `DTLS-SRTP` 与标准 `TLS`），无任何私有定制加密算法。若你的发行主体或特定司法辖区法务要求按标准端对端加密通讯应用提交年度自我分类报告（法国 ANSSI / 美国 BIS ERN），可在 App Store Connect 后台上传对应备案编号并将该键值按法务指引切换。

3. **隐私权限用途声明（`Info.plist` 四大媒体权限）**
   - `Info.plist` 已完整内置中英双语准确描述，严禁留空或写成泛化文案：
     - `NSCameraUsageDescription`：加密视频通话、拍照发送与扫描联系人二维码。
     - `NSMicrophoneUsageDescription`：录制加密语音条与 1v1 加密语音/视频通话。
     - `NSPhotoLibraryUsageDescription`：选择相册图片/视频进行端侧加密发送、识别二维码与设置头像。
     - `NSPhotoLibraryAddUsageDescription`：将本地解密后的图片、短视频或个人二维码名片保存至系统相册。

4. **网络安全策略（ATS 与 `capacitor://localhost` 安全上下文）**
   - iOS 端运行于 `capacitor://localhost` 安全上下文，完整启用 WebKit 原生 `crypto.subtle`、IndexedDB 与 WebRTC `getUserMedia`，且 `CAPBridgeViewController` 原生启用 `allowsInlineMediaPlayback = true` 配合 `<video playsinline webkit-playsinline>` 杜绝视频被系统全屏劫持。
   - `Info.plist` 中的 `NSAppTransportSecurity` **仅开启了 `NSAllowsLocalNetworking = true`**（仅放行模拟器 `127.0.0.1` 与局域网私有 IP 联调），**未全局关闭 ATS**，确保所有公网自托管域名强制走安全 TLS/HTTPS。

---

## 5. iOS / WebKit 专项兼容性对照表

| 能力项 | iOS / WKWebView 行为与兼容方案 |
| :--- | :--- |
| **安全区（刘海 / 灵动岛 / Home Indicator）** | `capacitor.config.ts` 设置 `ios.contentInset: 'never'` 与 `scrollEnabled: false`，统一由前端 `viewport-fit=cover` + CSS `env(safe-area-inset-*)` 精确控制顶栏、输入栏、灯箱、通话层与锁屏层间距。 |
| **气泡内短视频与视频通话** | 所有 `<video>` / `<audio>` 均声明 `playsinline` 与 `webkit-playsinline="true"`，结合 `CAPBridgeViewController` 内联播放策略，视频在气泡与通话画中画内原生渲染。 |
| **加密语音条录制** | iOS WebKit 不支持 `audio/webm` 录制时，`useVoiceRecorder.ts` 自动探测并回退至 `audio/mp4` / `audio/aac`（保存扩展名自动映射为 `.m4a`），跨端收发与波形寻址完全兼容。 |
| **状态栏与返回手势桥接** | `nativePlatform.ts` 在 `ios` 下仅调用 `StatusBar.setStyle` 与前后台防窥生命周期监听，自动跳过 Android 专属的 `StatusBar.setBackgroundColor`、`backButton` 与 `minimizeApp`。 |
