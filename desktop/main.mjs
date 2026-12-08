import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

process.env.VIDEOSTUDIO_EMBEDDED = '1';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let embeddedServer = null;
let serverUrl = '';

function getConfigPath() {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function getCookiesFilePath() {
  return path.join(app.getPath('userData'), 'cookies.txt');
}

function loadDesktopConfig() {
  const defaultOutDir = path.join(app.getPath('downloads'), 'VideoStudio_Conten');
  let config = {
    outputDir: defaultOutDir,
    outputMode: 'folder'
  };
  try {
    const cfgPath = getConfigPath();
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (typeof parsed.outputDir === 'string' && parsed.outputDir.trim()) {
        config.outputDir = parsed.outputDir.trim();
      }
      if (parsed.outputMode === 'zip' || parsed.outputMode === 'folder' || parsed.outputMode === 'both') {
        config.outputMode = parsed.outputMode;
      }
    }
  } catch {
    // use defaults
  }
  try {
    fs.mkdirSync(config.outputDir, { recursive: true });
  } catch {
    config.outputDir = defaultOutDir;
    fs.mkdirSync(defaultOutDir, { recursive: true });
  }
  return config;
}

function saveDesktopConfig(nextConfig) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getConfigPath(), JSON.stringify(nextConfig, null, 2), 'utf8');
  } catch {
    // ignore write error
  }
}

function loadSavedCookies() {
  try {
    const p = getCookiesFilePath();
    if (fs.existsSync(p)) {
      return fs.readFileSync(p, 'utf8');
    }
  } catch {
    // ignore
  }
  return '';
}

function saveCookiesText(text) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    if (text && text.trim()) {
      fs.writeFileSync(getCookiesFilePath(), text.trim(), 'utf8');
    } else if (fs.existsSync(getCookiesFilePath())) {
      fs.unlinkSync(getCookiesFilePath());
    }
  } catch {
    // ignore
  }
}

function cookiesToNetscapeFormat(cookies) {
  const header = '# Netscape HTTP Cookie File\n# Extracted by VideoStudio & Conten\n';
  const relevantDomains = [
    'youtube.com',
    'google.com',
    'youtu.be',
    'googlevideo.com',
    'facebook.com',
    'fbcdn.net',
    'instagram.com',
    'tiktok.com'
  ];

  const lines = [];
  for (const c of cookies) {
    const domain = c.domain || '';
    const cleanDomain = domain.replace(/^\./, '').toLowerCase();
    const isRelevant = relevantDomains.some((d) => cleanDomain === d || cleanDomain.endsWith('.' + d));
    if (!isRelevant) continue;

    const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const cookiePath = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = c.expirationDate ? String(Math.floor(c.expirationDate)) : '0';
    lines.push(`${domain}\t${includeSubdomains}\t${cookiePath}\t${secure}\t${expiry}\t${c.name}\t${c.value}`);
  }

  return lines.length > 0 ? header + lines.join('\n') + '\n' : '';
}

async function openCookieLoginWindow(platform) {
  const partition = 'persist:videostudio-auth';
  const authSession = session.fromPartition(partition);
  const loginUrl =
    platform === 'facebook'
      ? 'https://www.facebook.com/login/'
      : 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F';

  return await new Promise((resolve) => {
    let resolved = false;
    const finishAndExtract = async () => {
      if (resolved) return;
      resolved = true;
      try {
        const allCookies = await authSession.cookies.get({});
        const netscape = cookiesToNetscapeFormat(allCookies);
        if (netscape) {
          saveCookiesText(netscape);
        }
        resolve({ cookiesText: netscape, count: netscape ? netscape.split('\n').length - 3 : 0 });
      } catch {
        resolve({ cookiesText: loadSavedCookies(), count: 0 });
      }
    };

    const loginWin = new BrowserWindow({
      width: 1020,
      height: 760,
      parent: mainWindow || undefined,
      modal: false,
      title:
        platform === 'facebook'
          ? 'Đăng nhập Facebook — Bấm "Hoàn tất & Lấy Cookies" hoặc đóng cửa sổ sau khi đăng nhập'
          : 'Đăng nhập YouTube / Google — Bấm "Hoàn tất & Lấy Cookies" hoặc đóng cửa sổ sau khi đăng nhập',
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    const loginMenu = Menu.buildFromTemplate([
      {
        label: '✅ Hoàn tất & Lấy Cookies về App',
        click: async () => {
          await finishAndExtract();
          if (!loginWin.isDestroyed()) loginWin.close();
        }
      },
      {
        label: '🔄 Tải lại trang',
        click: () => {
          if (!loginWin.isDestroyed()) loginWin.reload();
        }
      }
    ]);
    loginWin.setMenu(loginMenu);

    loginWin.on('close', async () => {
      await finishAndExtract();
    });

    loginWin.on('closed', () => {
      if (!resolved) {
        resolved = true;
        resolve({ cookiesText: loadSavedCookies(), count: 0 });
      }
    });

    loginWin.loadURL(loginUrl);
  });
}

async function bootDesktopApp() {
  const distDir = path.join(__dirname, 'dist-web');
  const binDir = app.isPackaged
    ? path.join(process.resourcesPath, 'bin')
    : path.join(__dirname, 'resources', 'bin');

  const serverEntry = pathToFileURL(path.join(__dirname, 'dist-server', 'server.mjs')).href;
  const { startServer } = await import(serverEntry);

  const started = await startServer({
    port: 0,
    host: '127.0.0.1',
    distDir,
    binDir,
    isProd: true
  });

  embeddedServer = started.server;
  serverUrl = `http://127.0.0.1:${started.port}`;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    title: 'VideoStudio & Conten',
    autoHideMenuBar: true,
    backgroundColor: '#F3F6FA',
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(serverUrl);
}

ipcMain.handle('desktop:get-config', () => {
  const config = loadDesktopConfig();
  const cookiesText = loadSavedCookies();
  return {
    isDesktop: true,
    outputDir: config.outputDir,
    outputMode: config.outputMode,
    cookiesText
  };
});

ipcMain.handle('desktop:pick-folder', async () => {
  const current = loadDesktopConfig();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Chọn thư mục lưu video đã tải & đổi tên',
    defaultPath: current.outputDir,
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths?.[0]) {
    return { canceled: true, outputDir: current.outputDir };
  }
  const chosen = result.filePaths[0];
  fs.mkdirSync(chosen, { recursive: true });
  saveDesktopConfig({ ...current, outputDir: chosen });
  return { canceled: false, outputDir: chosen };
});

ipcMain.handle('desktop:set-output-mode', (_event, mode) => {
  const current = loadDesktopConfig();
  const safeMode = mode === 'zip' || mode === 'folder' || mode === 'both' ? mode : 'folder';
  saveDesktopConfig({ ...current, outputMode: safeMode });
  return { outputMode: safeMode };
});

ipcMain.handle('desktop:open-folder', async (_event, targetPath) => {
  const current = loadDesktopConfig();
  const dirToOpen = typeof targetPath === 'string' && targetPath.trim() ? targetPath.trim() : current.outputDir;
  if (fs.existsSync(dirToOpen)) {
    await shell.openPath(dirToOpen);
    return { ok: true };
  }
  return { ok: false };
});

ipcMain.handle('desktop:save-cookies', (_event, text) => {
  saveCookiesText(typeof text === 'string' ? text : '');
  return { ok: true };
});

ipcMain.handle('desktop:open-cookie-login', async (_event, platform) => {
  return await openCookieLoginWindow(platform === 'facebook' ? 'facebook' : 'youtube');
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(bootDesktopApp);

app.on('window-all-closed', () => {
  if (embeddedServer) {
    try {
      embeddedServer.close();
    } catch {
      // ignore
    }
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
