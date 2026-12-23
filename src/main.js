const { app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, screen, shell, nativeImage, net, session } = require('electron');
const path = require('path');
const fs = require('fs');

const YTM_URL = 'https://music.youtube.com';
const PARTITION = 'persist:ytmusic';

const MODE_SIZES = {
  pill: { width: 356, height: 98 },
  card: { width: 412, height: 204 },
  expanded: { width: 412, height: 516 },
};

const DEFAULT_SETTINGS = {
  mode: 'card',
  theme: 'glass',
  opacity: 0.94,
  alwaysOnTop: true,
  aboveGames: false,
  ghostMode: false,
  showVisualizer: true,
  firstRunDone: false,
  widgetBounds: null,
};

let ytmWindow = null;
let widgetWindow = null;
let tray = null;
let isQuitting = false;
let settings = { ...DEFAULT_SETTINGS };
let lastArtCache = { url: '', dataUrl: '' };

let playerState = {
  title: 'Нічого не грає',
  artist: 'Натисни Play або відкрий YouTube Music',
  album: '',
  artwork: '',
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 1,
  muted: false,
  likeStatus: 'INDIFFERENT',
  shuffle: false,
  repeat: 'NONE',
  hasTrack: false,
  loggedIn: null,
  visualizer: [],
};

function getAssetPath(filename) {
  const base = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'src', 'assets')
    : path.join(__dirname, 'assets');
  const candidate = path.join(base, filename);
  return fs.existsSync(candidate) ? candidate : path.join(__dirname, 'assets', filename);
}

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const file = getSettingsPath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      settings = { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
  if (!MODE_SIZES[settings.mode]) settings.mode = 'card';
  settings.ghostMode = false; // Never start locked in click-through mode
}

function saveSettings() {
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    // ignore write errors
  }
}

function getCleanUserAgent() {
  const chromeVersion = process.versions.chrome || '136.0.0.0';
  const major = chromeVersion.split('.')[0];
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

function getDefaultWidgetPosition(size) {
  const primary = screen.getPrimaryDisplay();
  const wa = primary.workArea;
  return {
    x: wa.x + wa.width - size.width - 24,
    y: wa.y + wa.height - size.height - 24,
  };
}

function clampPosition(x, y, width, height) {
  const displays = screen.getAllDisplays();
  const center = { x: x + width / 2, y: y + height / 2 };
  const target = displays.find((d) => {
    const a = d.workArea;
    return center.x >= a.x && center.x <= a.x + a.width && center.y >= a.y && center.y <= a.y + a.height;
  }) || screen.getPrimaryDisplay();

  const wa = target.workArea;
  const clampedX = Math.min(Math.max(x, wa.x - 12), wa.x + wa.width - width + 12);
  const clampedY = Math.min(Math.max(y, wa.y - 12), wa.y + wa.height - height + 12);
  return { x: Math.round(clampedX), y: Math.round(clampedY) };
}

function isAllowedAuthUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === 'music.youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube.com' ||
      host.endsWith('.google.com') ||
      host === 'google.com' ||
      host.endsWith('.gstatic.com') ||
      host.endsWith('.googleapis.com') ||
      host === 'accounts.youtube.com'
    );
  } catch {
    return false;
  }
}

function sendToWidget(channel, payload) {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send(channel, payload);
  }
}

function sendToYtm(channel, payload) {
  if (ytmWindow && !ytmWindow.isDestroyed()) {
    ytmWindow.webContents.send(channel, payload);
  }
}

function applyWidgetTopMost() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  if (settings.alwaysOnTop) {
    widgetWindow.setAlwaysOnTop(true, settings.aboveGames ? 'screen-saver' : 'floating', 1);
  } else {
    widgetWindow.setAlwaysOnTop(false);
  }
}

function applyGhostMode() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  if (settings.ghostMode) {
    widgetWindow.setIgnoreMouseEvents(true, { forward: true });
    widgetWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  } else {
    widgetWindow.setIgnoreMouseEvents(false);
    applyWidgetTopMost();
  }
  sendToWidget('settings-updated', settings);
  updateTrayMenu();
}

function setWidgetMode(mode) {
  if (!MODE_SIZES[mode]) return;
  const prevSize = MODE_SIZES[settings.mode] || MODE_SIZES.card;
  const nextSize = MODE_SIZES[mode];
  settings.mode = mode;

  if (widgetWindow && !widgetWindow.isDestroyed()) {
    const [curX, curY] = widgetWindow.getPosition();
    // Keep bottom-right corner anchored when expanding/collapsing
    const anchorRight = curX + prevSize.width;
    const anchorBottom = curY + prevSize.height;
    const clamped = clampPosition(
      anchorRight - nextSize.width,
      anchorBottom - nextSize.height,
      nextSize.width,
      nextSize.height
    );
    widgetWindow.setResizable(true);
    widgetWindow.setBounds({ x: clamped.x, y: clamped.y, width: nextSize.width, height: nextSize.height });
    widgetWindow.setResizable(false);
    settings.widgetBounds = { x: clamped.x, y: clamped.y };
  }

  saveSettings();
  sendToWidget('settings-updated', settings);
  updateTrayMenu();
}

function toggleWidgetVisibility() {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    createWidgetWindow();
    return;
  }
  if (widgetWindow.isVisible()) {
    widgetWindow.hide();
  } else {
    widgetWindow.showInactive();
  }
  updateTrayMenu();
}

function toggleYtmWindow(forceShow = false) {
  if (!ytmWindow || ytmWindow.isDestroyed()) {
    createYtmWindow(true);
    return;
  }
  if (forceShow) {
    if (ytmWindow.isMinimized()) ytmWindow.restore();
    ytmWindow.show();
    ytmWindow.focus();
    return;
  }
  if (ytmWindow.isVisible() && !ytmWindow.isMinimized()) {
    ytmWindow.hide();
  } else {
    if (ytmWindow.isMinimized()) ytmWindow.restore();
    ytmWindow.show();
    ytmWindow.focus();
  }
  updateTrayMenu();
}

function createYtmWindow(showInitially) {
  const cleanUA = getCleanUserAgent();
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(cleanUA);

  ytmWindow = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 820,
    minHeight: 540,
    show: showInitially,
    title: 'YouTube Music — Віджет',
    backgroundColor: '#09090d',
    autoHideMenuBar: true,
    icon: getAssetPath('icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'ytm-preload.js'),
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  ytmWindow.webContents.setUserAgent(cleanUA);
  ytmWindow.loadURL(YTM_URL, { userAgent: cleanUA });

  ytmWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          backgroundColor: '#0d0d12',
          icon: getAssetPath('icon.ico'),
          webPreferences: {
            partition: PARTITION,
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    }
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  ytmWindow.webContents.on('did-finish-load', () => {
    const currentUrl = ytmWindow.webContents.getURL();
    if (currentUrl.includes('music.youtube.com')) {
      ytmWindow.webContents.insertCSS(`
        ::-webkit-scrollbar { width: 8px; height: 8px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.16); border-radius: 99px; }
        ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.28); }
      `).catch(() => {});
    }
  });

  ytmWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      ytmWindow.hide();
      updateTrayMenu();
    }
  });

  ytmWindow.on('show', () => updateTrayMenu());
  ytmWindow.on('hide', () => updateTrayMenu());
}

function createWidgetWindow() {
  const size = MODE_SIZES[settings.mode] || MODE_SIZES.card;
  let pos = settings.widgetBounds;
  if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') {
    pos = getDefaultWidgetPosition(size);
  }
  pos = clampPosition(pos.x, pos.y, size.width, size.height);

  widgetWindow = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: size.width,
    height: size.height,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: settings.alwaysOnTop,
    backgroundColor: '#00000000',
    icon: getAssetPath('icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'widget-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  applyWidgetTopMost();
  widgetWindow.loadFile(path.join(__dirname, 'widget.html'));

  let moveTimer = null;
  widgetWindow.on('move', () => {
    if (!widgetWindow || widgetWindow.isDestroyed()) return;
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!widgetWindow || widgetWindow.isDestroyed()) return;
      const [x, y] = widgetWindow.getPosition();
      settings.widgetBounds = { x, y };
      saveSettings();
    }, 250);
  });

  widgetWindow.on('closed', () => {
    widgetWindow = null;
  });
}

function buildTrayTooltip() {
  if (!playerState.hasTrack) return 'YouTube Music — Віджет';
  const icon = playerState.isPlaying ? '▶' : '⏸';
  const text = `${icon} ${playerState.title} — ${playerState.artist}`;
  return text.length > 120 ? text.slice(0, 117) + '...' : text;
}

function updateTrayMenu() {
  if (!tray) return;
  const widgetVisible = widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible();
  const ytmVisible = ytmWindow && !ytmWindow.isDestroyed() && ytmWindow.isVisible();

  const headerLabel = playerState.hasTrack
    ? `${playerState.isPlaying ? '▶' : '⏸'} ${playerState.title}`.slice(0, 42)
    : 'YouTube Music — Віджет';

  const contextMenu = Menu.buildFromTemplate([
    { label: headerLabel, enabled: false },
    { type: 'separator' },
    {
      label: playerState.isPlaying ? 'Пауза (Ctrl+Alt+Space)' : 'Грати (Ctrl+Alt+Space)',
      click: () => sendToYtm('ytm-command', { action: 'play-pause' }),
    },
    {
      label: 'Наступний трек (Ctrl+Alt+→)',
      click: () => sendToYtm('ytm-command', { action: 'next' }),
    },
    {
      label: 'Попередній трек (Ctrl+Alt+←)',
      click: () => sendToYtm('ytm-command', { action: 'prev' }),
    },
    { type: 'separator' },
    {
      label: widgetVisible ? 'Сховати віджет (Ctrl+Alt+M)' : 'Показати віджет (Ctrl+Alt+M)',
      click: () => toggleWidgetVisibility(),
    },
    {
      label: ytmVisible ? 'Сховати вікно YouTube Music' : 'Відкрити YouTube Music (Ctrl+Alt+O)',
      click: () => toggleYtmWindow(),
    },
    {
      label: 'Режим віджета',
      submenu: [
        {
          label: 'Капсула (для ігор)',
          type: 'radio',
          checked: settings.mode === 'pill',
          click: () => setWidgetMode('pill'),
        },
        {
          label: 'Картка',
          type: 'radio',
          checked: settings.mode === 'card',
          click: () => setWidgetMode('card'),
        },
        {
          label: 'Розширений (текст пісні)',
          type: 'radio',
          checked: settings.mode === 'expanded',
          click: () => setWidgetMode('expanded'),
        },
      ],
    },
    {
      label: 'Поверх усіх вікон',
      type: 'checkbox',
      checked: settings.alwaysOnTop,
      click: (item) => {
        settings.alwaysOnTop = item.checked;
        saveSettings();
        applyWidgetTopMost();
        sendToWidget('settings-updated', settings);
      },
    },
    {
      label: 'Режим привида (кліки крізь віджет)',
      type: 'checkbox',
      checked: settings.ghostMode,
      accelerator: 'Ctrl+Alt+G',
      click: () => {
        settings.ghostMode = !settings.ghostMode;
        applyGhostMode();
      },
    },
    {
      label: 'Скинути позицію віджета',
      click: () => {
        if (!widgetWindow || widgetWindow.isDestroyed()) return;
        const size = MODE_SIZES[settings.mode] || MODE_SIZES.card;
        const pos = getDefaultWidgetPosition(size);
        widgetWindow.setPosition(pos.x, pos.y);
        settings.widgetBounds = pos;
        saveSettings();
      },
    },
    { type: 'separator' },
    {
      label: 'Вийти',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setToolTip(buildTrayTooltip());
  tray.setContextMenu(contextMenu);
}

function createTray() {
  const iconPath = getAssetPath('tray.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.on('click', () => toggleWidgetVisibility());
  tray.on('double-click', () => toggleYtmWindow(true));
  updateTrayMenu();
}

function registerShortcuts() {
  const shortcuts = [
    ['CommandOrControl+Alt+Space', () => sendToYtm('ytm-command', { action: 'play-pause' })],
    ['CommandOrControl+Alt+Right', () => sendToYtm('ytm-command', { action: 'next' })],
    ['CommandOrControl+Alt+Left', () => sendToYtm('ytm-command', { action: 'prev' })],
    ['CommandOrControl+Alt+Up', () => sendToYtm('ytm-command', { action: 'adjust-volume', value: 0.05 })],
    ['CommandOrControl+Alt+Down', () => sendToYtm('ytm-command', { action: 'adjust-volume', value: -0.05 })],
    ['CommandOrControl+Alt+M', () => toggleWidgetVisibility()],
    ['CommandOrControl+Alt+O', () => toggleYtmWindow()],
    [
      'CommandOrControl+Alt+G',
      () => {
        settings.ghostMode = !settings.ghostMode;
        applyGhostMode();
      },
    ],
  ];

  for (const [accel, handler] of shortcuts) {
    try {
      globalShortcut.register(accel, handler);
    } catch {
      // ignore if another app reserved the shortcut
    }
  }
}

function setupIpc() {
  let lastTrayTitle = '';

  ipcMain.on('ytm-state', (_event, data) => {
    if (!data || typeof data !== 'object') return;
    playerState = { ...playerState, ...data };
    sendToWidget('player-state', playerState);

    const key = `${playerState.isPlaying}|${playerState.title}|${playerState.artist}`;
    if (key !== lastTrayTitle) {
      lastTrayTitle = key;
      updateTrayMenu();
    }
  });

  ipcMain.on('ytm-visualizer', (_event, bars) => {
    if (Array.isArray(bars)) {
      sendToWidget('visualizer-data', bars);
    }
  });

  ipcMain.on('ytm-lyrics', (_event, payload) => {
    sendToWidget('lyrics-data', payload);
  });

  ipcMain.handle('get-initial-data', () => ({
    settings,
    state: playerState,
  }));

  ipcMain.on('widget-command', (_event, cmd) => {
    if (!cmd || !cmd.action) return;
    switch (cmd.action) {
      case 'open-ytm':
        toggleYtmWindow(cmd.forceShow !== false ? true : false);
        break;
      case 'toggle-ytm':
        toggleYtmWindow(false);
        break;
      case 'hide-widget':
        if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.hide();
        updateTrayMenu();
        break;
      case 'set-mode':
        setWidgetMode(cmd.value);
        break;
      case 'update-settings':
        if (cmd.value && typeof cmd.value === 'object') {
          const prevAbove = settings.aboveGames;
          const prevTop = settings.alwaysOnTop;
          const prevGhost = settings.ghostMode;
          settings = { ...settings, ...cmd.value };
          saveSettings();
          if (prevGhost !== settings.ghostMode) {
            applyGhostMode();
          } else if (prevTop !== settings.alwaysOnTop || prevAbove !== settings.aboveGames) {
            applyWidgetTopMost();
          }
          sendToWidget('settings-updated', settings);
          updateTrayMenu();
        }
        break;
      case 'fetch-lyrics':
        sendToYtm('ytm-command', { action: 'fetch-lyrics' });
        break;
      case 'quit':
        isQuitting = true;
        app.quit();
        break;
      default:
        sendToYtm('ytm-command', cmd);
        break;
    }
  });

  ipcMain.handle('fetch-artwork-data', async (_event, url) => {
    if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return '';
    if (lastArtCache.url === url && lastArtCache.dataUrl) {
      return lastArtCache.dataUrl;
    }
    try {
      const response = await net.fetch(url, {
        headers: { 'User-Agent': getCleanUserAgent() },
      });
      if (!response.ok) return '';
      const contentType = response.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) return '';
      const buf = Buffer.from(await response.arrayBuffer());
      const dataUrl = `data:${contentType};base64,${buf.toString('base64')}`;
      lastArtCache = { url, dataUrl };
      return dataUrl;
    } catch {
      return '';
    }
  });
}

// Single instance guard
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      widgetWindow.showInactive();
    } else {
      createWidgetWindow();
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.faerobodya.ytmusicwidget');
    loadSettings();
    setupIpc();

    const showMainFirst = !settings.firstRunDone;
    if (!settings.firstRunDone) {
      settings.firstRunDone = true;
      saveSettings();
    }

    createYtmWindow(showMainFirst);
    createWidgetWindow();
    createTray();
    registerShortcuts();
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', (e) => {
    // Keep alive in tray on Windows
    if (!isQuitting) {
      e.preventDefault();
    }
  });
}
