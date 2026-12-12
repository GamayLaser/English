# Cadence Windows 桌面版

在现有网页应用外加一层 Electron 窗口壳，直接加载已构建的页面与本地 Node 服务。
**不新增学习模块，不改展开/收起逻辑。**

## 组成

- `desktop/electron/main.cjs`：启动本地 `dist/server.js`，再打开桌面窗口
- `desktop/electron/media-proxy.cjs`：桌面专用媒体前门——本地 `MEDIA_ROOT` 未命中时，仅把 `/api/media/...` 回源到 `https://riverains.top`，转发 Range/206，成功后缓存到本机媒体目录
- `desktop/electron/preload.cjs`：最小预加载桥
- `desktop/electron-builder.yml`：Windows x64 zip 打包配置（含卡片图；`signAndEditExecutable: false`，以便在无 Wine 的 Linux 上打 zip）
- `desktop/start-windows.bat`：无 Electron 包时的备用启动方式
- `desktop/icon.png`：窗口图标（由安卓 launcher 放大到 512）

## 在 Windows 上怎么启动

### 方式 A：已打包的桌面程序（推荐）

1. 解压 `desktop-dist/Cadence-0.1.0-win-x64.zip`（或报告目录里的同名 zip）
2. 双击 `Cadence.exe`
3. 程序会自动拉起本地 Node 服务与媒体前门并打开窗口（默认端口 17831，占用时自动递增）

### 方式 B：开发 / 未打包

在项目根目录（需已执行 `npm run build`，并安装了 `electron`）：

```bat
npm run desktop:dev
```

或双击 `desktop\\start-windows.bat`（用系统浏览器打开，不经过 Electron；此备用路径**没有**媒体回源前门）。

## 在本机构建 Windows 包

```bash
npm run build
# 准备 local-media（卡片图 + 少量样例音频；已 gitignore，勿提交大文件）
npm install --save-dev electron@33.2.1 electron-builder@25.1.8
# 如需下载 Electron 二进制：node node_modules/electron/install.js
npm run desktop:pack:win
```

产物：

- `desktop-dist/Cadence-0.1.0-win-x64.zip` — 可分发的 Windows x64 压缩包
- `desktop-dist/win-unpacked/` — 未压缩目录，内含 `Cadence.exe`

说明：本配置关闭了 Windows 可执行文件签名/资源编辑（避免 Linux 上依赖 Wine）。如需 NSIS 安装包或给 exe 换图标资源，请在 Windows 本机或装有 Wine 的环境重新打包。

## 本地模式与媒体

- 默认 `AUTH_REQUIRED=false`，没有 MySQL 也能打开落地页与本地学习内容
- 学习记录可保存在浏览器本地；自行配置 `DATABASE_URL` 后可接 MySQL
- 桌面启动不会写入 DeepSeek Key；未配置时 AI 功能不可用（符合「不要调用真实 DeepSeek」）
- 包内带有不完整 `local-media`（卡片 webp + 少量样例音频）。听力和缺失媒体在首次请求时回源 `https://riverains.top` 并缓存到本机；回源失败仍返回 404，不会让窗口启动失败
- 媒体前门只允许合法 `/api/media/<type>/...` 路径，拒绝路径穿越与开放代理

## 红线

- 不改文本旁展开/收起（含 `ReaderLayout.tsx`、句子卡「显示中文 / 收起中文」）
- 不加新学习模块、不加底部导航
- 不推送、不部署网站、不发布安卓包
