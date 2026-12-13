# Android 应用内更新

从 1.2.0 / versionCode 3 开始，Cadence 使用固定发布签名。此前的临时调试包属于一次性过渡，用户已同意重新安装。以后保持 applicationId `com.gamay.english`、签名证书和 WebView `https://localhost` 来源不变，按递增 versionCode 覆盖安装。

## 用户流程

从 1.3.10 起，进入学习界面时会自动检查新版并显示更新入口。旧版用户可在“我的 → 检查更新”中手动检查版本、下载完整 APK，再点击安装。Android 未允许该来源安装时，页面提供系统授权入口；返回后仍需用户点击安装。下载、取消、重试和安装不会清理离线媒体、学习记录或 WebView 存储。签名、包名、版本或文件校验不符时停止更新，不提供卸载引导。

更新 APK 和临时文件仅在 `cacheDir/app-updates`；音视频仍在 `files/offline-media`。安装后旧更新包可以由更新模块清理，离线库不属于该清理范围。

## 固定签名

- 本地签名库和密码保存在原项目被 Git 忽略、仅当前用户可访问的 `local-media/deploy/android-signing/`。这些文件必须保留并安全备份，不要加入 Git 或放入网站目录。
- 用户已明确授权将新签名材料保存在 `GamayLaser/English` 的加密 Secrets：`CADENCE_ANDROID_KEYSTORE_BASE64` 和 `CADENCE_ANDROID_KEYSTORE_PASSWORD`。
- 仓库中的 `android/signing-certificate.sha256` 是公开证书指纹。CI 从实际 APK 证书核对它；缺少固定签名时不允许构建发布版，不能退回临时调试签名。

## 每次发布

1. 在 `android/app/version.properties` 增加版本号和 versionCode；同步 `android/release-notes.json`。
2. 测试后推送代码，通过 `Build Android APK` 工作流生成 `cadence-android-release`。工作流运行前端/后端测试、原生 JUnit、签名校验和同签名两版本的覆盖安装数据保留测试。
3. 取回该工作流的已验证产物，保留 `Cadence-X.Y.Z.apk` 和 `latest.json` 在同一个本地目录。
4. 先运行 `python scripts/publish-android-release.py --release-dir <目录>` 做本地核验，再添加 `--publish` 通过既有 SSH/SFTP 通道发布。独立工作区可用 `--identity`、`--known-hosts` 指定原项目的部署凭据文件路径，脚本不读取其内容。
5. APK 上传校验后才切换 `latest.json`。同版本不同字节或更低 versionCode 不允许覆盖发布；更新元数据 no-store，版本 APK 文件不可变。

公开入口：`/api/app-updates/latest` 和 `/api/app-updates/releases/Cadence-X.Y.Z.apk`。更新文件保存在现有服务器 `MEDIA_ROOT/app-updates`，不随网站代码构建目录切换而丢失。

## 验证边界

云端覆盖测试在同签名的两个 APK 间检查实际离线文件、离线索引、WebView 学习记录及 SharedPreferences；它不能代替每个手机品牌的安装授权界面验收。安装最终由 Android 系统和用户完成。
