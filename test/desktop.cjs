const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyan-desktop-'));
const executablePath = process.env.SHIYAN_TRIAL_EXE || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
let app;

async function findWindow(view) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      if (!page.url().includes(`view=${view}`)) continue;
      try {
        await page.waitForLoadState('domcontentloaded', { timeout: 1000 });
        const mode = await page.evaluate(() => document.body?.dataset.mode).catch(() => null);
        if (mode === view) return page;
      } catch { /* keep polling while the page navigates */ }
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Window ${view} did not finish loading.`);
}

async function launch() {
  if (!fs.existsSync(executablePath)) throw new Error('Electron executable is not present. Install Electron before running the Windows smoke test.');
  const args = process.env.SHIYAN_TRIAL_EXE ? [] : [root];
  app = await _electron.launch({ executablePath, args, cwd: root, env: { ...process.env, SHIYAN_USER_DATA: profile }, timeout: 15000 });
  const data = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(path.resolve(data).toLowerCase(), profile.toLowerCase(), 'Abort before touching a non-test profile');
  return findWindow('main');
}

async function close() {
  if (!app) return;
  const closing = app;
  app = null;
  await closing.close();
}

async function waitForValue(page, fn, arg, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await page.evaluate(fn, arg);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for the expected app state.');
}

async function clearLoginItem() {
  if (!app) return;
  try {
    await app.evaluate(({ app }) => app.setLoginItemSettings({
      openAtLogin: false,
      path: process.execPath,
      args: process.defaultApp ? [app.getAppPath()] : [],
    }));
  } catch { /* the app may already be gone */ }
}

async function testDesktop() {
  const main = await launch();
  assert.equal(await main.evaluate(() => typeof window.require), 'undefined');
  const iconLoaded = await app.evaluate(({ app, nativeImage }) => {
    const file = `${app.getAppPath()}/assets/icon.png`;
    return !nativeImage.createFromPath(file).isEmpty();
  });
  assert.equal(iconLoaded, true);
  console.log('Main window starts with sandboxed renderer and packaged icon');
  await main.locator('[data-view="calendar"]').click();
  await main.locator('.calendar-grid').waitFor();
  assert.equal(await main.locator('.calendar-weekdays span').count(), 7);
  assert.ok(await main.locator('.cal-cell').count() >= 28);
  await main.locator('.cal-day-panel').waitFor();
  await main.locator('[data-view="review"]').click();
  await main.locator('.review-cards').waitFor();
  assert.equal(await main.locator('.trend-col').count(), 7);
  await main.locator('[data-view="today"]').click();
  console.log('Calendar and review views render');
  await main.locator('#main-quick-title').fill('今天快速添加验收');
  await main.locator('#main-quick-title').press('Enter');
  await main.getByText('今天快速添加验收',{exact:true}).waitFor();
  assert.ok(await main.evaluate(async()=>{
    const s=await window.todo.get();
    return s.tasks.some(t=>t.title==='今天快速添加验收'&&t.due===s.today);
  }));
  await main.locator('[data-view="inbox"]').click();
  await main.locator('#main-quick-title').fill('主窗口添加');
  await main.locator('#main-quick-title').press('Enter');
  await main.getByText('主窗口添加',{exact:true}).waitFor();
  assert.ok(await main.evaluate(async()=>(await window.todo.get()).tasks.some(t=>t.title==='主窗口添加'&&t.due===null)));
  await main.locator('[data-view="today"]').click();
  await main.evaluate(() => window.todo.window('widget'));
  const widget = await findWindow('widget');
  await widget.evaluate(async () => {
    const { today } = await window.todo.get();
    await window.todo.act({ type: 'add', task: { title: '桌面组件添加', due: today } });
  });
  await main.getByText('桌面组件添加', { exact: true }).waitFor();
  const tasks = await main.evaluate(async () => (await window.todo.get()).tasks);
  assert.equal(tasks.find(task => task.title === '主窗口添加').due, null);
  const undated = widget.getByText('主窗口添加', { exact: true });
  assert.equal(await undated.count(), 0);
  const allTasks = widget.getByRole('button', { name: '全部待办' });
  await allTasks.click();
  await undated.waitFor();
  await allTasks.click();
  await undated.waitFor({ state: 'detached' });
  await widget.evaluate(async () => {
    const state = await window.todo.get();
    await window.todo.act({ type: 'complete', id: state.tasks.find(task => task.title === '桌面组件添加').id });
  });
  await main.locator('.completed-group .task.done').filter({ hasText: '桌面组件添加' }).waitFor();
  await main.evaluate(() => window.todo.act({ type: 'settings', settings: { role: 'hong', tone: 'night', topmost: true } }));
  await widget.waitForFunction(() => document.documentElement.dataset.role === 'hong' && document.documentElement.dataset.tone === 'night');
  await app.evaluate(({ BrowserWindow }) => {
    const widget = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('view=widget'));
    if (!widget.isAlwaysOnTop()) throw new Error('Widget setting was not applied');
    const [x, y] = widget.getPosition();
    widget.setPosition(x - 10, y + 7);
  });
  await waitForValue(main, async () => (await window.todo.get()).settings.widgetPosition);
  await widget.locator('#transparent-widget').click();
  await widget.locator('#widget-shell.is-transparent').waitFor();
  await main.locator('[data-view="settings"]').click();
  const transparency = main.getByLabel('桌面组件使用半透明背景');
  assert.equal(await transparency.isChecked(), true);
  await transparency.uncheck();
  await widget.locator('#widget-shell.is-transparent').waitFor({ state: 'detached' });
  await transparency.check();
  await widget.locator('#widget-shell.is-transparent').waitFor();
  await main.getByLabel('登录 Windows 时自动启动拾焰').check();
  await waitForValue(main, async () => (await window.todo.get()).settings.launchAtLogin);
  const login = await app.evaluate(({ app }) => app.getLoginItemSettings({ path: process.execPath, args: process.defaultApp ? [app.getAppPath()] : [] }).openAtLogin);
  assert.equal(login, true);
  await main.getByLabel('登录 Windows 时自动启动拾焰').uncheck();
  await waitForValue(main, async () => (await window.todo.get()).settings.launchAtLogin === false);
  const loginOff = await app.evaluate(({ app }) => app.getLoginItemSettings({ path: process.execPath, args: process.defaultApp ? [app.getAppPath()] : [] }).openAtLogin);
  assert.equal(loginOff, false);
  const appliedBounds = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(entry => entry.webContents.getURL().includes('view=main'));
    win.setBounds({ x: 140, y: 120, width: 880, height: 640 });
    return win.getNormalBounds();
  });
  // Windows can round a logical dimension by one pixel at fractional display scale.
  assert.ok(Math.abs(appliedBounds.width - 880) <= 1 && Math.abs(appliedBounds.height - 640) <= 1);
  await waitForValue(main, async expected => {
    const bounds = (await window.todo.get()).settings.windowBounds;
    return bounds && bounds.width === expected.width && bounds.height === expected.height;
  }, appliedBounds);
  const selected = await main.evaluate(async () => (await window.todo.get()).settings);
  console.log('Two-window state, completion, appearance, pinning, startup toggle and window bounds work');
  await close();
  const reopened = await launch();
  const read = await reopened.evaluate(() => window.todo.get());
  assert.equal(read.tasks.length, tasks.length);
  assert.equal(read.settings.tone, 'night');
  assert.equal(read.settings.widgetOpen, true);
  assert.equal(read.settings.widgetTransparent, true);
  assert.deepEqual(read.settings.widgetPosition, selected.widgetPosition);
  assert.ok(read.settings.windowBounds, 'Saved window bounds should persist');
  const boundsNow = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(entry => entry.webContents.getURL().includes('view=main')).getBounds());
  assert.ok(Math.abs(boundsNow.width - appliedBounds.width) <= 1, JSON.stringify({boundsNow,appliedBounds,saved:read.settings.windowBounds}));
  assert.ok(Math.abs(boundsNow.height - appliedBounds.height) <= 1);
  assert.ok(Math.abs(boundsNow.x - read.settings.windowBounds.x) <= 2);
  assert.ok(Math.abs(boundsNow.y - read.settings.windowBounds.y) <= 2);
  console.log('Relaunch reloads persisted task, widget and main window state');
  const reminderId = await reopened.evaluate(async () => {
    const state = await window.todo.get();
    const next = await window.todo.act({ type: 'add', task: { title: '提醒调度', due: state.today, reminder: Date.now() + 1200 } });
    return next.tasks.at(-1).id;
  });
  await waitForValue(reopened, async id => {
    const task = (await window.todo.get()).tasks.find(row => row.id === id);
    return Boolean(task && ['sent', 'missed'].includes(task.reminderState));
  }, reminderId, 15000);
  console.log('Reminder scheduling reaches a final state');
}

testDesktop().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await clearLoginItem();
  await close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
});
