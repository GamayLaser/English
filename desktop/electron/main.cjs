const { app, BrowserWindow, shell: electronShell } = require("electron");
const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const net = require("node:net");
const { startMediaFrontDoor } = require("./media-proxy.cjs");

const PREFERRED_PORT = Number(process.env.CADENCE_PORT || 17831);
const READY_TIMEOUT_MS = 60_000;
const MEDIA_ORIGIN = process.env.MEDIA_ORIGIN || "https://riverains.top";

/** @type {import('node:child_process').ChildProcess | null} */
let serverProcess = null;
/** @type {import('node:http').Server | null} */
let frontDoor = null;
/** @type {BrowserWindow | null} */
let mainWindow = null;
let shuttingDown = false;

function runtimeRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "cadence");
  }
  // Dev / unpackaged: repo root (desktop/electron -> ../..)
  return path.resolve(__dirname, "..", "..");
}

function findFreePort(startPort) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      const server = net.createServer();
      server.unref();
      server.on("error", (err) => {
        if (err && err.code === "EADDRINUSE") tryPort(port + 1);
        else reject(err);
      });
      server.listen(port, "127.0.0.1", () => {
        server.close(() => resolve(port));
      });
    };
    tryPort(startPort);
  });
}

function waitForServer(port, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(
        { hostname: "127.0.0.1", port, path: "/", timeout: 2000 },
        (res) => {
          res.resume();
          resolve();
        },
      );
      req.on("error", () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error("Cadence server did not become ready in time"));
          return;
        }
        setTimeout(tick, 250);
      });
      req.on("timeout", () => {
        req.destroy();
      });
    };
    tick();
  });
}

function startServer(port, mediaRoot) {
  const root = runtimeRoot();
  const serverJs = path.join(root, "dist", "server.js");
  if (!fs.existsSync(serverJs)) {
    throw new Error("Missing dist/server.js at " + serverJs + ". Run npm run build first.");
  }
  const clientDir = path.join(root, "dist", "client");
  if (!fs.existsSync(path.join(clientDir, "index.html"))) {
    throw new Error("Missing dist/client/index.html. Run npm run build first.");
  }

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    PORT: String(port),
    SERVE_STATIC: "1",
    STATIC_ROOT: clientDir,
    AUTH_REQUIRED: process.env.AUTH_REQUIRED || "false",
    // Do not inherit or invent AI keys; leave empty unless the user set them outside this app.
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY || "",
    // Upstream still has MEDIA_ROOT for any non-proxied paths; the desktop
    // front door owns /api/media with origin fallback + cache.
    MEDIA_ROOT: mediaRoot,
  };

  serverProcess = spawn(process.execPath, [serverJs], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  serverProcess.stdout?.on("data", (buf) => {
    process.stdout.write("[cadence-server] " + buf);
  });
  serverProcess.stderr?.on("data", (buf) => {
    process.stderr.write("[cadence-server] " + buf);
  });
  serverProcess.on("exit", (code, signal) => {
    serverProcess = null;
    if (!shuttingDown) {
      console.error("Cadence server exited unexpectedly", { code, signal });
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(
          "data:text/html;charset=utf-8," +
            encodeURIComponent(
              "<h1>Cadence 服务已退出</h1><p>请关闭窗口后重新打开应用。</p>",
            ),
        );
      }
    }
  });
}

function stopServer() {
  shuttingDown = true;
  if (frontDoor) {
    try {
      frontDoor.close();
    } catch {
      // ignore
    }
    frontDoor = null;
  }
  if (!serverProcess || serverProcess.killed) return;
  try {
    serverProcess.kill();
  } catch {
    // ignore
  }
  serverProcess = null;
}

async function createWindow(port) {
  const iconCandidates = [
    path.join(runtimeRoot(), "desktop", "icon.png"),
    path.join(__dirname, "icon.png"),
  ];
  const icon = iconCandidates.find((p) => fs.existsSync(p));

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 640,
    title: "Cadence",
    backgroundColor: "#1C4532",
    autoHideMenuBar: true,
    icon: icon || undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    electronShell.openExternal(url);
    return { action: "deny" };
  });

  await mainWindow.loadURL("http://127.0.0.1:" + port + "/");
}

app.whenReady().then(async () => {
  try {
    const root = runtimeRoot();
    const mediaRoot =
      process.env.MEDIA_ROOT || path.join(root, "local-media");
    // Public port for the window; upstream Cadence server on a private port.
    const publicPort = await findFreePort(PREFERRED_PORT);
    const upstreamPort = await findFreePort(publicPort + 1);
    startServer(upstreamPort, mediaRoot);
    await waitForServer(upstreamPort, READY_TIMEOUT_MS);
    frontDoor = await startMediaFrontDoor({
      mediaRoot,
      originBase: MEDIA_ORIGIN,
      upstreamPort,
      listenHost: "127.0.0.1",
      listenPort: publicPort,
    });
    console.log(
      "[cadence-desktop] media front door on " +
        publicPort +
        " (upstream " +
        upstreamPort +
        ", MEDIA_ROOT=" +
        mediaRoot +
        ", origin=" +
        MEDIA_ORIGIN +
        ")",
    );
    await createWindow(publicPort);
  } catch (error) {
    console.error(error);
    const message = error instanceof Error ? error.message : String(error);
    const win = new BrowserWindow({
      width: 720,
      height: 420,
      title: "Cadence",
      autoHideMenuBar: true,
    });
    await win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          "<h1>Cadence 启动失败</h1><pre style='white-space:pre-wrap'>" +
            message.replace(/</g, "&lt;") +
            "</pre>",
        ),
    );
  }
});

app.on("window-all-closed", () => {
  stopServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  stopServer();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    // Restart flow is left to the user after a full quit on Windows.
  }
});
