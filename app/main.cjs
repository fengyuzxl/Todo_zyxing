const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, Tray } = require('electron');
const path = require('node:path');
const { createStore } = require('./store.cjs');

const TITLE = '拾焰';
const PAGE = path.join(__dirname, 'ui.html');
const WIDGET = { width: 326, height: 490 };
const CHROME = {
  yue: { day: '#f8f5ef', color: '#e7f0ed', night: '#202938', duet: '#eae6fa', deep: '#142c32' },
  hong: { day: '#fbf1ee', color: '#eee6ef', night: '#30232f', duet: '#e8efd9', deep: '#30243e' },
};
const ICON = path.join(__dirname, '..', 'assets', 'icon.png');
const ICON_ICO = path.join(__dirname, '..', 'assets', 'icon.ico');
const trayImage = () => nativeImage.createFromPath(ICON_ICO);
const appIcon = () => nativeImage.createFromPath(ICON);
let mainWindow, widgetWindow, tray, store, reminderTimer, widgetMoveTimer, mainBoundsTimer;
let cloud;
let quitting = false;
let lastTick = 0;
let lastDay = '';
let currentOverlay = '';
let appliedLaunchAtLogin = null;
const notifications = new Set();

app.setName(TITLE);
if (process.env.SHIYAN_USER_DATA) app.setPath('userData', path.resolve(process.env.SHIYAN_USER_DATA));
if (process.platform === 'win32') app.setAppUserModelId(process.defaultApp ? process.execPath : 'com.shiyan.todo');

function report(error) {
  console.error(error);
  if (!quitting) dialog.showErrorBox(TITLE, error instanceof Error ? error.message : String(error));
}

function options(settings) {
  return { height: 35, color: CHROME[settings.role][settings.tone], symbolColor: ['night', 'deep'].includes(settings.tone) ? '#f6f2ed' : '#25262b' };
}

const mist = require('./mist.cjs');
function sendState() {
  if(!quitting) mist(store.snapshot());
  const state = store.snapshot();
  for (const win of [mainWindow, widgetWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send('todo:changed', state);
  }
  if (mainWindow && process.platform === 'win32' && !mainWindow.isDestroyed()) {
    const overlay = `${state.settings.role}:${state.settings.tone}`;
    if (currentOverlay !== overlay) {
      mainWindow.setTitleBarOverlay(options(state.settings));
      currentOverlay = overlay;
    }
  }
  if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.setAlwaysOnTop(state.settings.topmost);
  applyLoginItem(state.settings);
  return state;
}

function applyLoginItem(settings) {
  if (process.platform !== 'win32' || appliedLaunchAtLogin === settings.launchAtLogin) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: settings.launchAtLogin,
      path: process.execPath,
      args: process.defaultApp ? [app.getAppPath()] : [],
    });
    appliedLaunchAtLogin = settings.launchAtLogin;
  } catch (error) {
    console.error('无法更新开机自启设置', error);
  }
}

function persistWindow(settings) {
  return store.updateWindow(settings);
}

function safePosition(position) {
  const primary = screen.getPrimaryDisplay().workArea;
  if (!position) return { x: primary.x + Math.max(0, primary.width - WIDGET.width - 22), y: primary.y + 45 };
  const display = screen.getDisplayNearestPoint({ x: position.x + Math.round(WIDGET.width / 2), y: position.y + 35 });
  const area = display.workArea;
  return {
    x: Math.max(area.x, Math.min(position.x, area.x + area.width - WIDGET.width)),
    y: Math.max(area.y, Math.min(position.y, area.y + area.height - WIDGET.height)),
  };
}

function safeMainBounds(bounds) {
  const width = Math.max(620, Math.min(bounds.width, 10_000));
  const height = Math.max(470, Math.min(bounds.height, 10_000));
  const displays = screen.getAllDisplays();
  const visible = displays.some(display => {
    const area = display.workArea;
    const overlapX = Math.min(bounds.x + width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapY = Math.min(bounds.y + height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapX >= 160 && overlapY >= 120;
  });
  if (!visible) {
    const area = screen.getPrimaryDisplay().workArea;
    return { width, height, x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2) };
  }
  const area = screen.getDisplayMatching({ x: bounds.x, y: bounds.y, width, height }).workArea;
  return {
    width,
    height,
    x: Math.max(area.x - width + 160, Math.min(bounds.x, area.x + area.width - 160)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - 80)),
  };
}

function secure(win, view) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.loadFile(PAGE, { query: { view } }).catch(report);
}

function windowOptions() {
  const settings = store ? store.snapshot().settings : { role: 'yue', tone: 'day' };
  return {
    title: TITLE,
    show: false,
    backgroundColor: CHROME[settings.role][settings.tone],
    autoHideMenuBar: true,
    icon: appIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
}

function saveMainBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { x, y, width, height } = mainWindow.getNormalBounds();
  try { persistWindow({ windowBounds: { x, y, width, height } }); } catch (error) { console.error(error); }
}

function createMain() {
  const saved = store.snapshot().settings.windowBounds;
  const geometry = saved ? safeMainBounds(saved) : { width: 1010, height: 755 };
  mainWindow = new BrowserWindow({
    ...windowOptions(), ...geometry, minWidth: 620, minHeight: 470,
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: options(store.snapshot().settings) } : {}),
  });
  if (saved) {
    // Constructor frame metrics and setBounds can round differently at fractional DPI.
    mainWindow.setBounds(geometry);
    const actual = mainWindow.getNormalBounds();
    if (actual.width !== geometry.width || actual.height !== geometry.height) {
      mainWindow.setBounds({ ...geometry,
        width: Math.max(620, 2 * geometry.width - actual.width),
        height: Math.max(470, 2 * geometry.height - actual.height) });
    }
  }
  const saveBoundsSoon = () => {
    clearTimeout(mainBoundsTimer);
    mainBoundsTimer = setTimeout(saveMainBounds, 300);
  };
  mainWindow.on('resize', saveBoundsSoon);
  mainWindow.on('move', saveBoundsSoon);
  mainWindow.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    saveMainBounds();
    mainWindow.hide();
    notifyTrayOnce();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  secure(mainWindow, 'main');
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) { createMain(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function saveWidgetPosition() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  const { x, y } = widgetWindow.getBounds();
  persistWindow({ widgetPosition: { x, y } });
}

function hideWidget() {
  if (widgetWindow?.isVisible()) saveWidgetPosition();
  clearTimeout(widgetMoveTimer);
  persistWindow({ widgetOpen: false });
  widgetWindow?.hide();
  return sendState();
}

function showWidget() {
  const settings = store.snapshot().settings;
  persistWindow({ widgetOpen: true });
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    widgetWindow = new BrowserWindow({ ...windowOptions(), ...WIDGET, ...safePosition(settings.widgetPosition), frame: false, transparent: true, backgroundColor: "#00000000", resizable: false, skipTaskbar: true, maximizable: false, minimizable: false, alwaysOnTop: settings.topmost });
    widgetWindow.once('ready-to-show', () => {
      if (store.snapshot().settings.widgetOpen) widgetWindow?.showInactive();
    });
    widgetWindow.on('move', () => {
      clearTimeout(widgetMoveTimer);
      widgetMoveTimer = setTimeout(() => { try { saveWidgetPosition(); } catch (error) { report(error); } }, 250);
    });
    widgetWindow.on('close', event => {
      if (quitting) return;
      event.preventDefault();
      try { hideWidget(); } catch (error) { report(error); }
    });
    widgetWindow.on('closed', () => { widgetWindow = null; });
    secure(widgetWindow, 'widget');
  } else {
    const { x, y } = safePosition(settings.widgetPosition);
    widgetWindow.setPosition(x, y);
    widgetWindow.showInactive();
  }
  return sendState();
}

let trayHintShown = false;
function notifyTrayOnce() {
  if (trayHintShown || !tray || process.platform !== 'win32') return;
  trayHintShown = true;
  tray.displayBalloon({ title: TITLE, content: '仍在托盘运行，可继续接收提醒。右键托盘图标可退出。' });
}

function installTray() {
  tray = new Tray(trayImage());
  tray.setToolTip(TITLE);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开主窗口', click: showMain },
    { label: '显示桌面组件', click: () => { try { showWidget(); } catch (error) { report(error); } } },
    { type: 'separator' },
    { label: '退出拾焰', click: () => app.quit() },
  ]));
  tray.on('double-click', showMain);
}

function showNotification(task) {
  const notification = new Notification({ title: '拾焰 · 待办提醒', body: task.title });
  notifications.add(notification);
  notification.on('click', showMain);
  const release = () => notifications.delete(notification);
  notification.on('close', release);
  notification.on('failed', () => {
    release();
    try { store.markReminderFailed(task.id, task.reminder); sendState(); } catch (error) { console.error(error); }
  });
  notification.show();
  setTimeout(release, 60_000).unref();
}

function checkReminders(resumed = false) {
  const now = Date.now();
  const active = !resumed && lastTick > 0 && now >= lastTick && now - lastTick <= 30_000;
  const result = store.checkReminders(active ? lastTick - 1 : now, active && Notification.isSupported());
  lastTick = now;
  const day = store.snapshot().today;
  if (result.changed || day !== lastDay) sendState();
  lastDay = day;
  for (const task of result.notify) showNotification(task);
}

function sender(event) {
  for (const win of [mainWindow, widgetWindow]) {
    if (win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame) return win;
  }
  throw new Error('此窗口不能访问本地待办。');
}

function registerIpc() {
  ipcMain.handle('todo:cloud',async(event,action,key)=>{
    if(sender(event)!==mainWindow)throw Error('请在主窗口管理账号');
    return cloud.configure(action,key);
  });
  ipcMain.handle('todo:get', event => { sender(event); return store.snapshot(); });
  ipcMain.handle('todo:act', (event, action) => {
    sender(event);
    store.dispatch(action);
    if(action.type!=='settings')cloud.schedule();
    return sendState();
  });
  ipcMain.handle('todo:window', (event, action) => {
    const win = sender(event);
    if (action === 'main') { showMain(); return; }
    if (action === 'widget') return showWidget();
    if (action === 'hide') {
      if (win === widgetWindow) return hideWidget();
      mainWindow.hide();
      notifyTrayOnce();
      return;
    }
    throw new Error('不支持此窗口操作。');
  });
  ipcMain.handle('todo:backup', (event, mode) => {
    const win = sender(event);
    if (win !== mainWindow || !['export', 'import'].includes(mode)) throw new Error('请在主窗口管理数据备份。');
    return chooseBackup(win, mode);
  });
}

async function chooseBackup(win, mode) {
  const filters = [{ name: '拾焰备份', extensions: ['json'] }];
  if (mode === 'export') {
    const pick = await dialog.showSaveDialog(win, { title: '导出拾焰备份', defaultPath: `拾焰备份-${store.snapshot().today}.json`, filters });
    if (pick.canceled || !pick.filePath) return { ok: false, message: '' };
    store.exportTo(pick.filePath);
    return { ok: true, message: '已导出待办、清单与配色。' };
  }
  const pick = await dialog.showOpenDialog(win, { title: '选择拾焰备份', properties: ['openFile'], filters });
  if (pick.canceled || !pick.filePaths.length) return { ok: false, message: '' };
  const backup = store.readBackup(pick.filePaths[0]);
  const current = store.snapshot();
  const decision = await dialog.showMessageBox(win, {
    title: '恢复拾焰备份', type: 'warning', buttons: ['取消', '恢复并替换'],
    defaultId: 0, cancelId: 0, noLink: true,
    message: `使用备份中的 ${backup.tasks.length} 项任务和 ${backup.lists.length} 个清单？`,
    detail: `这会替换当前 ${current.tasks.length} 项任务和 ${current.lists.length} 个清单。当前数据会先在应用数据目录保存一份副本。`,
  });
  if (decision.response !== 1) return { ok: false, message: '' };
  store.restoreBackup(backup);
  cloud.schedule();
  sendState();
  return { ok: true, message: '已恢复备份，原数据也已保存一份副本。' };
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (store) showMain(); });
  app.on('before-quit', () => {
    quitting = true;
    clearInterval(reminderTimer);
    clearTimeout(widgetMoveTimer);
    clearTimeout(mainBoundsTimer);
    if (store && mainWindow && !mainWindow.isDestroyed()) saveMainBounds();
    if (store && widgetWindow?.isVisible()) try { saveWidgetPosition(); } catch (error) { console.error(error); }
  });
  app.whenReady().then(() => {
    try { store = createStore(require('./desktop-sync.cjs').storeDirectory(app.getPath('userData'))); }
    catch (error) {
      dialog.showErrorBox('无法打开拾焰数据', `${error.message}\n原数据没有改动。数据目录：${app.getPath('userData')}`);
      app.quit();
      return;
    }
    Menu.setApplicationMenu(null);
    cloud = require('./desktop-sync.cjs')(app.getPath('userData'),store,require('electron').safeStorage,sendState,require('electron').net.fetch,
      room=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('todo:sync-room',room);}, next=>{store=next;});
    cloud.run();
    setInterval(()=>cloud.run(),60000).unref();
    powerMonitor.on('resume',()=>cloud.run());
    registerIpc();
    installTray();
    applyLoginItem(store.snapshot().settings);
    createMain();
    mist(store.snapshot());
    screen.on('display-metrics-changed',()=>{if(!quitting)mist(store.snapshot())});
    if (store.snapshot().settings.widgetOpen) showWidget();
    const reconcile = resumed => { try { checkReminders(resumed); } catch (error) { console.error(error); } };
    reconcile(true);
    reminderTimer = setInterval(() => reconcile(false), 2500);
    powerMonitor.on('resume', () => reconcile(true));
    screen.on('display-removed', () => {
      if (!widgetWindow) return;
      const { x, y } = safePosition(store.snapshot().settings.widgetPosition);
      widgetWindow.setPosition(x, y);
    });
    app.on('activate', showMain);
  }).catch(error => { report(error); app.quit(); });
}
