const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, localDay } = require('../app/store.cjs');

const date = (month, day, hour = 9, min = 0) => new Date(2026, month - 1, day, hour, min).getTime();
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyan-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = date(12, 3);
  const store = createStore(dir, () => now);
  return { dir, store, clock: () => now, setNow: value => { now = value; } };
}
const add = (store, task) => store.dispatch({ type: 'add', task }).tasks.at(-1);
const change = (store, type, id) => store.dispatch({ type, id });

test('preserves mobile pins and ordering across desktop validation and cloud merge', t => {
  const core = require('../app/task-core.js');
  const sync = require('../app/cloud-sync.js');
  const { store } = fixture(t);
  const a = add(store, { title: 'A' });
  add(store, { title: 'B' });
  const state = store.snapshot();
  const base = { tasks: state.tasks, lists: state.lists };
  const phone = structuredClone(state);
  core.apply(phone, core.moveAction(phone.tasks, 0, 1), date(12, 3));
  assert.equal([...phone.tasks].sort(core.compareOrder)[0].title, 'B');
  core.apply(phone, { type: 'pin', id: a.id }, date(12, 3));
  const desktop = structuredClone(base);
  desktop.tasks[0].notes = 'desktop edit';
  const merged = sync.merge(base, desktop, phone);
  const ordered = core.validateState({ ...state, ...merged }).tasks.sort(core.compareOrder);
  assert.equal(ordered[0].id, a.id);
  assert.equal(ordered[0].order, 1);
  assert.equal(ordered[0].notes, 'desktop edit');
  assert.equal(ordered[0].pinnedAt, date(12, 3));
});

test('persists tasks, lists, date-only values, and appearance across restarts', t => {
  const { dir, store, clock, setNow } = fixture(t);
  const list = store.dispatch({ type: 'add-list', name: '工作' }).lists[0];
  add(store, { title: '收件不加日期' });
  add(store, { title: '今天', due: '2026-12-03', listId: list.id, priority: 'high' });
  assert.equal(store.snapshot().settings.mist, false);
  store.dispatch({ type: 'settings', settings: { role: 'hong', tone: 'night', mist: true, topmost: true, widgetTransparent: true } });
  store.updateWindow({ widgetOpen: true, widgetPosition: { x: 18, y: 25 } });
  setNow(date(12, 4));
  const reopened = createStore(dir, clock).snapshot();
  assert.equal(reopened.today, '2026-12-04');
  assert.equal(reopened.tasks[0].due, null);
  assert.equal(reopened.tasks[1].due, '2026-12-03');
  assert.deepEqual(reopened.settings, { role: 'hong', tone: 'night', mist: true, mistOpacity: 70, widgetOpen: true, topmost: true, widgetTransparent: true, widgetPosition: { x: 18, y: 25 }, launchAtLogin: false, windowBounds: null });
  assert.equal(reopened.lists[0].name, '工作');
  assert.throws(() => add(store, { title: '不可能的日期', due: '2026-02-30' }), /日期/);
  assert.throws(() => add(store, { title: '无日期重复', repeat: 'daily' }), /日期/);
});

test('mist opacity defaults for older settings and persists independently of both switches', t => {
  const { dir, store, clock } = fixture(t);
  const legacy = store.snapshot();
  delete legacy.settings.mistOpacity;
  legacy.settings.widgetTransparent = true;
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(legacy));
  const restored = createStore(dir, clock);
  assert.equal(restored.snapshot().settings.mistOpacity, 70);
  const setOpacity = mistOpacity => restored.dispatch({ type: 'settings', settings: { mistOpacity } });
  for (const value of [100, 70, 0]) {
    setOpacity(value);
    const { settings } = createStore(dir, clock).snapshot();
    assert.equal(settings.mistOpacity, value);
    assert.equal(settings.mist, false);
    assert.equal(settings.widgetTransparent, true);
  }
  for (const value of [null, false, '70', -1, 50, 101]) assert.throws(() => setOpacity(value), /透明度/);
  restored.dispatch({ type: 'settings', settings: { mist: true, widgetTransparent: false } });
  assert.equal(createStore(dir, clock).snapshot().settings.mistOpacity, 0);
});

test('weekly completion skips missed weeks, preserves reminder time, and undo removes only the pristine successor', t => {
  const { store } = fixture(t);
  const task = add(store, { title: '周例行', due: '2026-11-19', repeat: 'weekly', reminder: date(11, 18, 14, 30) });
  const completed = change(store, 'complete', task.id);
  const next = completed.tasks.find(row => !row.doneAt);
  assert.equal(next.due, '2026-12-10');
  assert.equal(next.reminder, date(12, 9, 14, 30));
  assert.equal(change(store, 'complete', task.id).tasks.length, 2);
  const undone = change(store, 'undo', task.id).tasks;
  assert.deepEqual(undone, [task]);
  const edited = change(store, 'complete', task.id).tasks.find(row => row.generatedFrom === task.id);
  store.dispatch({ type: 'edit', id: edited.id, task: { ...edited, title: '已改下一期' } });
  assert.throws(() => change(store, 'undo', task.id), /下一次任务已变更/);
});

test('daily repeat uses the next day after a late completion, and advances early from its scheduled date', t => {
  const { store } = fixture(t);
  const late = add(store, { title: '之前的任务', due: '2026-11-30', repeat: 'daily' });
  const early = add(store, { title: '预先完成', due: '2026-12-08', repeat: 'daily' });
  assert.equal(change(store, 'complete', late.id).tasks.at(-1).due, '2026-12-04');
  assert.equal(change(store, 'complete', early.id).tasks.at(-1).due, '2026-12-09');
});

test('trash preserves task details; restore precedes completion and permanent deletion is guarded', t => {
  const { store } = fixture(t);
  const item = add(store, { title: '回收站测试', notes: '保留这段内容' });
  assert.throws(() => change(store, 'purge', item.id), /回收站/);
  assert.notEqual(change(store, 'trash', item.id).tasks[0].deletedAt, null);
  assert.equal(change(store, 'complete', item.id).tasks[0].doneAt, null);
  const restored = change(store, 'restore', item.id).tasks[0];
  assert.equal(restored.deletedAt, null);
  assert.equal(restored.notes, item.notes);
  change(store, 'trash', item.id);
  assert.equal(change(store, 'purge', item.id).tasks.length, 0);
});

test('list operations reject duplicates and move associated tasks back out of the deleted list', t => {
  const { store } = fixture(t);
  const { id } = store.dispatch({ type: 'add-list', name: 'Project' }).lists[0];
  assert.throws(() => store.dispatch({ type: 'add-list', name: ' project ' }), /同名/);
  add(store, { title: '整理计划', listId: id });
  assert.equal(store.dispatch({ type: 'edit-list', id, name: '规划' }).lists[0].name, '规划');
  const state = store.dispatch({ type: 'delete-list', id });
  assert.equal(state.lists.length, 0);
  assert.equal(state.tasks[0].listId, null);
});

test('backup import validates and preserves the previous state alongside app data', t => {
  const { dir, store } = fixture(t);
  const target = path.join(dir, 'backup.json');
  add(store, { title: '在备份里' });
  store.exportTo(target);
  add(store, { title: '恢复前的新增任务' });
  const invalid = path.join(dir, 'invalid.json');
  fs.writeFileSync(invalid, '{"version":2}');
  assert.throws(() => store.readBackup(invalid), /版本/);
  assert.throws(() => store.restoreBackup({ version: 1, tasks: null }), /格式/);
  assert.equal(store.snapshot().tasks.length, 2);
  const restored = store.restoreBackup(store.readBackup(target));
  assert.deepEqual(restored.tasks.map(task => task.title), ['在备份里']);
  const old = fs.readdirSync(dir).find(file => file.startsWith('before-import-'));
  assert.equal(store.readBackup(path.join(dir, old)).tasks.length, 2);
});

test('reminders distinguish missed from active and do not repeat notifications', t => {
  const { setNow, store } = fixture(t);
  const future = add(store, { title: '运行时触发', reminder: date(12, 3, 9, 15) });
  const missed = add(store, { title: '退出时错过', reminder: date(12, 3, 8) });
  const ignored = add(store, { title: '已经做完', reminder: date(12, 3, 8) });
  change(store, 'complete', ignored.id);
  setNow(date(12, 3, 9, 16));
  const result = store.checkReminders(date(12, 3, 9, 14));
  assert.deepEqual(result.notify, [{ id: future.id, title: future.title, reminder: future.reminder }]);
  const status = id => store.snapshot().tasks.find(task => task.id === id).reminderState;
  assert.equal(status(missed.id), 'missed');
  assert.equal(status(ignored.id), null);
  assert.deepEqual(store.checkReminders(date(12, 3, 7)), { changed: false, notify: [] });
  store.dispatch({ type: 'clear-missed' });
  assert.equal(status(missed.id), 'seen');
  assert.equal(localDay(date(12, 3, 23)), '2026-12-03');
});

test('stores startup preference and main window bounds with validation', t => {
  const { store } = fixture(t);
  assert.equal(store.dispatch({ type: 'settings', settings: { launchAtLogin: true } }).settings.launchAtLogin, true);
  store.updateWindow({ windowBounds: { x: 120, y: 90, width: 900, height: 620 } });
  assert.deepEqual(store.snapshot().settings.windowBounds, { x: 120, y: 90, width: 900, height: 620 });
  assert.throws(() => store.updateWindow({ windowBounds: { x: 0, y: 0, width: 100, height: 100 } }), /窗口位置/);
  assert.throws(() => store.dispatch({ type: 'settings', settings: { launchAtLogin: 'yes' } }), /设置值无效/);
  store.updateWindow({ windowBounds: null });
  assert.equal(store.snapshot().settings.windowBounds, null);
});

test('disk write failures do not publish partially changed state', t => {
  const { dir, store } = fixture(t);
  const file = path.join(dir, 'tasks.json');
  fs.mkdirSync(file);
  assert.throws(() => add(store, { title: '保存会失败' }));
  assert.deepEqual(store.snapshot().tasks, []);
  assert.equal(store.snapshot().revision, 0);
  assert.deepEqual(fs.readdirSync(dir), ['tasks.json']);
});

test('a corrupt file cannot replace local state on startup', t => {
  const { dir } = fixture(t);
  const file = path.join(dir, 'tasks.json');
  fs.writeFileSync(file, 'corrupt data');
  assert.throws(() => createStore(dir), /有效/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'corrupt data');
});
