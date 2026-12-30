import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, ipcMain, safeStorage, shell } from 'electron';
import {
  DEFAULT_GEMINI_MODEL,
  generatePatchWithUserKey,
  sanitizeModelName,
} from './geminiService.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_EXTERNAL_URLS = new Set(['https://aistudio.google.com/apikey']);

function getConfigPath() {
  return path.join(app.getPath('userData'), 'ai-config.json');
}

function readStoredConfig() {
  const cfgPath = getConfigPath();
  if (!fs.existsSync(cfgPath)) {
    return { encryptedKeyBase64: null, model: DEFAULT_GEMINI_MODEL };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const encryptedKeyBase64 =
      typeof raw?.encryptedKeyBase64 === 'string' && raw.encryptedKeyBase64.length > 0
        ? raw.encryptedKeyBase64
        : null;
    const model = sanitizeModelName(raw?.model);
    return { encryptedKeyBase64, model };
  } catch {
    return { encryptedKeyBase64: null, model: DEFAULT_GEMINI_MODEL };
  }
}

function writeStoredConfig(cfg) {
  const cfgPath = getConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
}

function getDecryptedApiKey() {
  const cfg = readStoredConfig();
  if (!cfg.encryptedKeyBase64) return null;
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    const buf = Buffer.from(cfg.encryptedKeyBase64, 'base64');
    return safeStorage.decryptString(buf);
  } catch {
    return null;
  }
}

function buildKeyStatus() {
  const cfg = readStoredConfig();
  const encryptionAvailable = safeStorage.isEncryptionAvailable();
  return {
    hasKey: Boolean(cfg.encryptedKeyBase64 && encryptionAvailable),
    model: cfg.model,
    encryptionAvailable,
  };
}

function registerIpcHandlers() {
  ipcMain.handle('ai:get-key-status', () => buildKeyStatus());

  ipcMain.handle('ai:save-config', (_event, payload) => {
    if (typeof payload !== 'object' || payload === null) {
      return { ok: false, error: '잘못된 설정 요청입니다.', status: buildKeyStatus() };
    }

    const current = readStoredConfig();
    const nextModel =
      payload.model !== undefined ? sanitizeModelName(payload.model) : current.model;

    let nextEncryptedKey = current.encryptedKeyBase64;
    if (payload.apiKey !== undefined) {
      if (typeof payload.apiKey !== 'string') {
        return { ok: false, error: 'API 키는 문자열이어야 합니다.', status: buildKeyStatus() };
      }
      const trimmedKey = payload.apiKey.trim();
      if (trimmedKey.length > 0) {
        if (trimmedKey.length < 10 || /\s/.test(trimmedKey)) {
          return {
            ok: false,
            error: '올바른 Gemini API 키 형식이 아닙니다 (공백 없이 10자 이상 입력).',
            status: buildKeyStatus(),
          };
        }
        if (!safeStorage.isEncryptionAvailable()) {
          return {
            ok: false,
            error: '이 환경에서는 OS 보안 저장소(DPAPI)를 사용할 수 없어 키를 저장하지 않았습니다.',
            status: buildKeyStatus(),
          };
        }
        nextEncryptedKey = safeStorage.encryptString(trimmedKey).toString('base64');
      }
    }

    try {
      writeStoredConfig({ encryptedKeyBase64: nextEncryptedKey, model: nextModel });
      return { ok: true, status: buildKeyStatus() };
    } catch {
      return {
        ok: false,
        error: '설정 파일을 저장하지 못했습니다.',
        status: buildKeyStatus(),
      };
    }
  });

  ipcMain.handle('ai:clear-api-key', () => {
    const current = readStoredConfig();
    try {
      writeStoredConfig({ encryptedKeyBase64: null, model: current.model });
      return { ok: true, status: buildKeyStatus() };
    } catch {
      return {
        ok: false,
        error: 'API 키를 삭제하지 못했습니다.',
        status: buildKeyStatus(),
      };
    }
  });

  ipcMain.handle('ai:generate-patch', async (_event, payload) => {
    const apiKey = getDecryptedApiKey();
    const { model } = readStoredConfig();
    if (typeof payload !== 'object' || payload === null) {
      return { operation: 'update_meta', measures: [], error: '요청 형식이 올바르지 않습니다.' };
    }
    return generatePatchWithUserKey({
      apiKey: apiKey ?? '',
      model,
      prompt: payload.prompt,
      score: payload.score,
    });
  });

  ipcMain.handle('app:open-external', async (_event, rawUrl) => {
    if (typeof rawUrl === 'string' && ALLOWED_EXTERNAL_URLS.has(rawUrl)) {
      await shell.openExternal(rawUrl);
      return true;
    }
    return false;
  });
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 540,
    title: '오선악보 스케치 에디터',
    autoHideMenuBar: true,
    backgroundColor: '#171a21',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ALLOWED_EXTERNAL_URLS.has(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (ALLOWED_EXTERNAL_URLS.has(url)) {
        void shell.openExternal(url);
      }
    }
  });

  const indexPath = path.join(app.getAppPath(), 'dist', 'index.html');
  void win.loadFile(indexPath);
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
