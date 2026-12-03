const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DAY = 86_400_000;
const MAX_FILE = 20 * 1024 * 1024;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw new Error(message); };
const oneOf = (value, options, message) => options.includes(value) ? value : fail(message);
const padded = n => String(n).padStart(2, '0');
const localDay = (value = new Date()) => {
  const date = new Date(value);
  return `${String(date.getFullYear()).padStart(4, '0')}-${padded(date.getMonth() + 1)}-${padded(date.getDate())}`;
};
const dayIndex = value => Date.parse(`${value}T00:00:00Z`) / DAY;
const calendarDate = value => {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('请选择有效的截止日期。');
  const time = dayIndex(value) * DAY;
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) fail('请选择有效的截止日期。');
  return value;
};
const stamp = value => value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999) ? value : fail('时间格式无效。');
const text = (value, max, message, allowEmpty = false) => {
  if (typeof value !== 'string' || value.length > max) fail(message);
  const result = value.trim();
  if (!result && !allowEmpty) fail(message);
  return result;
};
const key = value => {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) fail('数据标识不正确。');
  return value;
};
const nullableKey = value => value === null ? null : key(value);
const boolean = value => typeof value === 'boolean' ? value : fail('设置值无效。');
const empty = () => ({ version: 1, revision: 0, tasks: [], lists: [], settings: { role: 'yue', tone: 'day', widgetOpen: false, topmost: false, widgetTransparent: false, widgetPosition: null, launchAtLogin: false, windowBounds: null } });

function taskFields(input, lists) {
  if (!isObject(input)) fail('任务格式无效。');
  const result = {
    title: text(input.title, 160, '请输入 1–160 字的任务标题。'),
    notes: text(input.notes ?? '', 5000, '备注最多 5000 字。', true),
    listId: nullableKey(input.listId ?? null),
    priority: oneOf(input.priority ?? 'normal', ['low', 'normal', 'high'], '优先级无效。'),
    due: calendarDate(input.due ?? null),
    reminder: stamp(input.reminder ?? null),
    repeat: oneOf(input.repeat ?? 'none', ['none', 'daily', 'weekly'], '重复规则无效。'),
  };
  if (result.listId !== null && !lists.some(list => list.id === result.listId)) fail('所选清单不存在。');
  if (result.repeat !== 'none' && !result.due) fail('重复任务需要截止日期。');
  return result;
}

function settingsFields(input, allowPosition = true) {
  if (!isObject(input)) fail('设置格式无效。');
  const result = {};
  if ('role' in input) result.role = oneOf(input.role, ['yue', 'hong'], '角色无效。');
  if ('tone' in input) result.tone = oneOf(input.tone, ['day', 'color', 'night', 'duet', 'deep'], '配色无效。');
  if ('topmost' in input) result.topmost = boolean(input.topmost);
  if ('widgetTransparent' in input) result.widgetTransparent = boolean(input.widgetTransparent);
  if ('launchAtLogin' in input) result.launchAtLogin = boolean(input.launchAtLogin);
  if (allowPosition && 'widgetOpen' in input) result.widgetOpen = boolean(input.widgetOpen);
  if (allowPosition && 'widgetPosition' in input) {
    const p = input.widgetPosition;
    if (p !== null && (!isObject(p) || !Number.isSafeInteger(p.x) || !Number.isSafeInteger(p.y) || Math.abs(p.x) > 100_000 || Math.abs(p.y) > 100_000)) fail('组件位置无效。');
    result.widgetPosition = p ? { x: p.x, y: p.y } : null;
  }
  if (allowPosition && 'windowBounds' in input) {
    const b = input.windowBounds;
    const valid = isObject(b)
      && ['x', 'y', 'width', 'height'].every(k => Number.isSafeInteger(b[k]))
      && b.width >= 620 && b.width <= 10_000 && b.height >= 470 && b.height <= 10_000
      && Math.abs(b.x) <= 100_000 && Math.abs(b.y) <= 100_000;
    if (b !== null && !valid) fail('窗口位置无效。');
    result.windowBounds = b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
  }
  return result;
}

function validateState(input) {
  if (!isObject(input) || input.version !== 1 || !Array.isArray(input.tasks) || !Array.isArray(input.lists)) fail('无法读取此备份：格式或版本不支持。');
  const lists = input.lists.map(list => {
    if (!isObject(list)) fail('清单格式无效。');
    return { id: key(list.id), name: text(list.name, 40, '清单名称必须在 1–40 字之间。') };
  });
  if (new Set(lists.map(list => list.id)).size !== lists.length || new Set(lists.map(list => list.name.toLocaleLowerCase())).size !== lists.length) fail('备份中有重复的清单。');
  const tasks = input.tasks.map(task => {
    if (!isObject(task)) fail('任务格式无效。');
    const row = {
      ...taskFields(task, lists), id: key(task.id), createdAt: stamp(task.createdAt),
      doneAt: stamp(task.doneAt), deletedAt: stamp(task.deletedAt),
      reminderState: oneOf(task.reminderState, [null, 'sent', 'missed', 'seen'], '提醒状态无效。'),
      seriesId: nullableKey(task.seriesId ?? null), generatedFrom: nullableKey(task.generatedFrom ?? null),
      pristine: boolean(task.pristine ?? false),
    };
    if (row.createdAt === null || (row.repeat !== 'none' && row.seriesId === null)) fail('重复任务或创建时间无效。');
    return row;
  });
  if (new Set(tasks.map(task => task.id)).size !== tasks.length) fail('备份中有重复的任务。');
  const activeSeries = tasks.filter(task => !isInactive(task) && task.seriesId).map(task => task.seriesId);
  if (new Set(activeSeries).size !== activeSeries.length) fail('同一个重复系列不能有多个未完成实例。');
  const revision = input.revision;
  if (!Number.isSafeInteger(revision) || revision < 0 || revision > Number.MAX_SAFE_INTEGER - 1000) fail('版本记录无效。');
  return { version: 1, revision, tasks, lists, settings: { ...empty().settings, ...settingsFields(input.settings) } };
}

function isInactive(task) {
  return task.doneAt !== null || task.deletedAt !== null;
}

function nextOccurrence(due, today, repeat) {
  const step = repeat === 'weekly' ? 7 : 1;
  const dueDay = dayIndex(due);
  const elapsed = dayIndex(today) - dueDay;
  const delta = step * Math.max(1, Math.floor(elapsed / step) + 1);
  return { due: calendarDate(new Date((dueDay + delta) * DAY).toISOString().slice(0, 10)), delta };
}

function shiftLocalDays(time, delta) {
  if (time === null) return null;
  const reminder = new Date(time);
  reminder.setDate(reminder.getDate() + delta);
  return stamp(reminder.valueOf());
}

function apply(state, action, now) {
  if (!isObject(action)) fail('操作无效。');
  if (action.type === 'add') {
    const task = taskFields(action.task, state.lists);
    const id = randomUUID();
    state.tasks.push({ ...task, id, createdAt: now, doneAt: null, deletedAt: null, reminderState: null, seriesId: task.repeat === 'none' ? null : id, generatedFrom: null, pristine: false });
    return;
  }
  if (action.type === 'settings') {
    state.settings = { ...state.settings, ...settingsFields(action.settings, false) };
    return;
  }
  if (action.type === 'clear-missed') {
    state.tasks.forEach(task => { if (task.reminderState === 'missed') task.reminderState = 'seen'; });
    return;
  }
  if (['add-list', 'edit-list', 'delete-list'].includes(action.type)) {
    const list = action.type === 'add-list' ? null : state.lists.find(row => row.id === action.id);
    if (action.type !== 'add-list' && !list) fail('清单已不存在。');
    if (action.type === 'delete-list') {
      state.lists = state.lists.filter(row => row !== list);
      for (const task of state.tasks) {
        if (task.listId === list.id) {
          task.listId = null;
          task.pristine = false;
        }
      }
      return;
    }
    const name = text(action.name, 40, '请输入 1–40 字的清单名称。');
    if (state.lists.some(row => row !== list && row.name.toLocaleLowerCase() === name.toLocaleLowerCase())) fail('已有同名清单。');
    if (list) list.name = name;
    else state.lists.push({ id: randomUUID(), name });
    return;
  }
  const task = state.tasks.find(row => row.id === action.id);
  if (!task) fail('此任务已不存在。');
  const relatedOpen = () => state.tasks.find(row => row !== task && row.seriesId !== null && row.seriesId === task.seriesId && !isInactive(row));
  switch (action.type) {
    case 'edit': {
      if (task.deletedAt !== null) fail('请先恢复此任务。');
      const fields = taskFields(action.task, state.lists);
      if (fields.reminder !== task.reminder) task.reminderState = null;
      Object.assign(task, fields);
      if (fields.repeat !== 'none' && task.seriesId === null) task.seriesId = randomUUID();
      task.pristine = false;
      return;
    }
    case 'complete': {
      if (isInactive(task)) return;
      task.doneAt = now;
      if (task.repeat !== 'none' && !relatedOpen()) {
        const next = nextOccurrence(task.due, localDay(now), task.repeat);
        state.tasks.push({ ...task, id: randomUUID(), createdAt: now, due: next.due, reminder: shiftLocalDays(task.reminder, next.delta), doneAt: null, reminderState: null, generatedFrom: task.id, pristine: true });
      }
      return;
    }
    case 'undo': {
      if (task.deletedAt !== null || task.doneAt === null) fail('此任务不能撤销完成。');
      const children = state.tasks.filter(row => row.generatedFrom === task.id);
      const successor = children[0];
      if (children.length > 1 || (successor && (isInactive(successor) || !successor.pristine)) || (relatedOpen() && relatedOpen() !== successor)) fail('下一次任务已变更，无法撤销本次完成。');
      if (successor) state.tasks = state.tasks.filter(row => row !== successor);
      task.doneAt = null;
      return;
    }
    case 'trash':
      if (task.deletedAt === null) task.deletedAt = now;
      return;
    case 'restore':
      if (task.deletedAt === null) return;
      if (task.doneAt === null && relatedOpen()) fail('此重复任务已有未完成实例，暂不能恢复。');
      task.deletedAt = null;
      return;
    case 'purge':
      if (task.deletedAt === null) fail('只能彻底删除回收站中的任务。');
      state.tasks = state.tasks.filter(row => row !== task);
      return;
    default:
      fail('不支持此操作。');
  }
}

function writeAtomic(target, value) {
  const encoded = JSON.stringify(value, null, 2) + '\n';
  if (Buffer.byteLength(encoded, 'utf8') > MAX_FILE) fail('待办数据超过 20 MB，无法保存。请先导出备份，再清理不需要的内容。');
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}-${randomUUID()}.tmp`);
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, encoded, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, target);
  } finally {
    if (fd !== null) fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
  }
}

function readState(file) {
  if (fs.statSync(file).size > MAX_FILE) fail('备份超过 20 MB，无法读取。');
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
  catch (error) { if (error instanceof SyntaxError) fail('文件不是有效的拾焰数据。'); throw error; }
  return validateState(data);
}

function createStore(directory, clock = Date.now) {
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'tasks.json');
  let state;
  try { state = readState(file); }
  catch (error) { if (error.code === 'ENOENT') state = empty(); else throw error; }
  const snapshot = () => ({ ...structuredClone(state), today: localDay(clock()) });
  function commit(change) {
    const draft = structuredClone(state);
    const result = change(draft);
    if (result === false) return snapshot();
    draft.revision++;
    writeAtomic(file, draft);
    state = draft;
    return snapshot();
  }
  return {
    snapshot,
    dispatch: action => commit(draft => apply(draft, action, clock())),
    updateWindow: settings => commit(draft => {
      const merged = { ...draft.settings, ...settingsFields(settings) };
      if (JSON.stringify(merged) === JSON.stringify(draft.settings)) return false;
      draft.settings = merged;
    }),
    checkReminders(cutoff, canNotify = true) {
      const now = clock();
      const due = state.tasks.filter(task => !isInactive(task) && task.reminder !== null && task.reminder <= now && task.reminderState === null);
      if (!due.length) return { changed: false, notify: [] };
      const ids = new Set(due.map(task => task.id));
      const notify = due.filter(task => canNotify && task.reminder >= cutoff).map(task => ({ id: task.id, title: task.title, reminder: task.reminder }));
      const notifiedIds = new Set(notify.map(task => task.id));
      commit(draft => {
        for (const task of draft.tasks) if (ids.has(task.id)) task.reminderState = notifiedIds.has(task.id) ? 'sent' : 'missed';
      });
      return { changed: true, notify };
    },
    markReminderFailed(id, reminder) {
      return commit(draft => {
        const task = draft.tasks.find(row => row.id === id);
        if (!task || task.reminder !== reminder || task.reminderState !== 'sent') return false;
        task.reminderState = 'missed';
      });
    },
    exportTo(filename) { writeAtomic(filename, state); },
    readBackup(filename) { return readState(filename); },
    restoreBackup(backup) {
      const decoded = validateState(backup);
      const previous = path.join(directory, `before-import-${clock()}-${randomUUID()}.json`);
      writeAtomic(previous, state);
      return commit(draft => {
        draft.tasks = decoded.tasks;
        draft.lists = decoded.lists;
        draft.settings.role = decoded.settings.role;
        draft.settings.tone = decoded.settings.tone;
      });
    },
  };
}

module.exports = { createStore, localDay, validateState };
