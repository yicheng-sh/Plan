# CipherChat Android 原生打包与安全签名指南（Capacitor 6）

本指南说明如何在本机或 CI 环境中将 `Chat/chat_front/` 打包为可安装的 Android Debug / Release APK。

---

## 1. 环境前置要求

| 组件 | 推荐版本 | 检查命令 |
| :--- | :--- | :--- |
| **Node.js** | 20 LTS+ | `node -v` |
| **JDK** | **JDK 17**（Gradle 8 / AGP 8 必需） | `java -version` |
| **Android SDK** | API 34+（可通过 Android Studio 或 Command-line Tools 安装） | `echo $ANDROID_HOME` |

### macOS 快速配置示例
```bash
# 1. 安装 JDK 17（示例使用 Homebrew）
brew install openjdk@17
export JAVA_HOME=$(/usr/libexec/java_home -v 17)

# 2. 配置 Android SDK 环境变量（若已安装 Android Studio，默认路径如下）
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

---

## 2. 一键同步与构建 Debug APK

```bash
cd Chat/chat_front

# 仅构建 Web 产物并同步到 android/ 工程
npm run cap:sync

# 构建并输出可安装的 Debug APK
npm run android:build:debug
```

构建成功后，Debug APK 输出路径为：
```text
Chat/chat_front/android/app/build/outputs/apk/debug/app-debug.apk
```

安装到已开启 USB 调试的手机或模拟器：
```bash
adb install -r Chat/chat_front/android/app/build/outputs/apk/debug/app-debug.apk
```

> **提示（Android 模拟器连本机后端）**：首次在 App 中打开登录页时，会自动提示填写「服务器地址」；若后端运行在开发机 `127.0.0.1:8090`，在 Android 模拟器中请填写 `http://10.0.2.2:8090`（或使用已配置 HTTPS 证书的自托管域名）。生产环境强烈建议使用 **HTTPS + WSS**（`capacitor.config.ts` 默认关闭 `allowMixedContent`）。

---

## 3. 安全生成 Release 签名与构建 Release APK

> **安全红线**：`*.jks`、`*.keystore` 与 `keystore.properties` 已加入 `.gitignore`，**严禁提交至 Git 仓库**。

### 3.1 生成独立发布密钥库（保存在仓库目录之外的安全位置）
```bash
keytool -genkeypair -v \
  -keystore "$HOME/cipherchat-release.jks" \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -alias cipherchat
```

### 3.2 创建本地 `Chat/chat_front/android/keystore.properties`（不会被 Git 跟踪）
```properties
storeFile=/absolute/path/to/cipherchat-release.jks
storePassword=YOUR_STRONG_STORE_PASSWORD
keyAlias=cipherchat
keyPassword=YOUR_STRONG_KEY_PASSWORD
```

### 3.3 构建签名 Release APK
```bash
cd Chat/chat_front
npm run android:build:release
```

输出路径：
```text
Chat/chat_front/android/app/build/outputs/apk/release/app-release.apk
```

---

## 4. Android 原生安全与 WebRTC 权限说明

1. **安全上下文**：`capacitor.config.ts` 配置 `androidScheme: 'https'`、`hostname: 'localhost'`，确保 Android WebView 具备完整安全上下文，解锁浏览器原生 `crypto.subtle`（Signal / AES-256-GCM / PBKDF2）、IndexedDB 与 WebRTC `getUserMedia`。
2. **WebRTC 权限桥接**：`MainActivity.java` 覆写了 `BridgeWebChromeClient.onPermissionRequest`，严格校验请求来源为 `https://localhost`，动态向系统申请 `RECORD_AUDIO` / `CAMERA` 运行时权限后才授予 WebView，杜绝第三方页面越权调用硬件。
3. **局域网/明文 HTTP 调试说明**：生产默认 `allowMixedContent: false` 且禁用明文 HTTP 混合内容；仅在本地内网调试未配 HTTPS 的后端时，可按需在 `android/app/src/main/res/xml/network_security_config.xml` 中为特定开发主机添加白名单（切勿用于公网正式发布包）。
