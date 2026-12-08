const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const { empty, apply, validateState, localDay, settingsFields, isInactive } = require('./task-core.js');
const MAX_FILE = 20 * 1024 * 1024;
const fail = message => { throw new Error(message); };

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
    replaceSynced(data) {
      const decoded = validateState({ ...state, ...data });
      return commit(draft => { draft.tasks = decoded.tasks; draft.lists = decoded.lists; });
    },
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
