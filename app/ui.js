'use strict';

const api = window.todo;
const mode = new URLSearchParams(location.search).get('view') === 'widget' ? 'widget' : 'main';
if(mode==='main'){
  const watch=ShiyanHosted.watch(()=>{void api.cloud('signal');});
  api.onSyncRoom(watch);
  window.addEventListener('online',()=>{void api.cloud('signal');});
  void api.cloud('status').then(status=>watch(status.room));
}
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const PRIORITY = { high: 0, normal: 1, low: 2 };
const byId = id => document.getElementById(id);
let state = null;
let widgetShowAll = false;
let view = { type: 'today', id: null };
let searchOpen = false;
let searchQuery = '';
let editingId = null;
let listEditingId = null;
let toastTimer = null;
let toastHandler = null;
let pendingFocus = null;
let calendarCursor = null;
let calendarSelected = null;

document.body.dataset.mode = mode;

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'on') for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'value') node.value = value;
    else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'autofocus' || key === 'required') node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}

const pad = n => String(n).padStart(2, '0');
function dateParts(day) {
  const [y, m, d] = day.split('-').map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
function dayDiff(day) {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${state.today}T00:00:00Z`)) / 86_400_000);
}
function localDayOf(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function addDays(day, delta) {
  const date = new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}
function shortDate(day, withYear = false) {
  const { y, m, d } = dateParts(day);
  return `${withYear || y !== dateParts(state.today).y ? `${y} 年 ` : ''}${m} 月 ${d} 日`;
}
function dateHeadline() {
  const { m, d, weekday } = dateParts(state.today);
  return `${m} 月 ${d} 日，星期${WEEKDAYS[weekday]}`;
}
function dueLabel(day) {
  const diff = dayDiff(day);
  if (diff < 0) return `逾期 ${-diff} 天`;
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff > 1 && diff <= 6) return `周${WEEKDAYS[dateParts(day).weekday]}`;
  return shortDate(day);
}
function reminderLabel(epoch) {
  const date = new Date(epoch);
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const day = localDayOf(date);
  const diff = dayDiff(day);
  if (diff === 0) return `提醒 ${time}`;
  if (diff === 1) return `提醒 明天 ${time}`;
  if (diff === -1) return `提醒 昨天 ${time}`;
  return `提醒 ${shortDate(day)} ${time}`;
}
function toLocalInput(epoch) {
  const date = new Date(epoch);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function listName(id) {
  return state.lists.find(list => list.id === id)?.name ?? null;
}
function sortOpen(a, b) {
  return PRIORITY[a.priority] - PRIORITY[b.priority]
    || (a.due ?? '9999-99-99').localeCompare(b.due ?? '9999-99-99')
    || a.createdAt - b.createdAt;
}

function isOpen(task) {
  return !task.deletedAt && !task.doneAt;
}
function openTasks() {
  return state.tasks.filter(isOpen);
}
function countOpen(predicate = () => true) {
  return openTasks().filter(predicate).length;
}
function missedTasks() {
  return openTasks().filter(task => task.reminderState === 'missed').sort((a, b) => a.reminder - b.reminder);
}
function currentList() {
  return view.type === 'list' ? state.lists.find(list => list.id === view.id) ?? null : null;
}

function applyState(next) {
  state = next;
  document.documentElement.dataset.role = state.settings.role;
  document.documentElement.dataset.tone = state.settings.tone;
  render();
}
function applyTheme() {
  document.documentElement.dataset.role = state.settings.role;
  document.documentElement.dataset.tone = state.settings.tone;
}

async function act(action, { quiet = false } = {}) {
  try {
    const next = await api.act(action);
    applyState(next);
    return next;
  } catch (error) {
    if (!quiet) showToast(error.message || '操作失败', { error: true });
    throw error;
  }
}

function showToast(message, { error = false, undo = null } = {}) {
  const toast = byId('toast');
  byId('toast-text').textContent = message;
  toast.classList.toggle('error', error);
  byId('toast-undo').hidden = !undo;
  toastHandler = undo;
  toast.hidden = false;
  clearTimeout(toastTimer);
  if (!undo && !error && message) toastTimer = setTimeout(hideToast, 3200);
  if (undo || error) toastTimer = setTimeout(hideToast, 8000);
}
function hideToast() {
  clearTimeout(toastTimer);
  byId('toast').hidden = true;
  toastHandler = null;
}
function showError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function dateDescription(task) {
  return task.due ? dueLabel(task.due) : '无日期';
}

function taskRow(task, { widget = false, compact = false } = {}) {
  const done = Boolean(task.doneAt);
  const overdue = task.due && dayDiff(task.due) < 0 && !done && !task.deletedAt;
  const row = h('li', { class: `task${done ? ' done' : ''}${task.deletedAt ? ' no-toggle' : ''}`, dataset: { taskId: task.id } });
  if (!task.deletedAt) {
    row.append(h('button', {
      class: 'task-toggle',
      type: 'button',
      'aria-pressed': String(done),
      title: done ? '撤销完成' : '完成此任务',
      'aria-label': `${done ? '撤销完成' : '完成'}：${task.title}`,
      on: { click: () => toggleTask(task) },
    }, h('span', { class: 'box' }, done ? icon('i-tick') : null)));
  }
  const sub = [];
  const name = listName(task.listId);
  if (name) sub.push(h('span', { text: name }));
  if (task.notes) sub.push(h('span', { text: task.notes }));
  if (task.repeat !== 'none') sub.push(h('span', { text: task.repeat === 'daily' ? '每天重复' : '每周重复' }));
  const copy = h('div', { class: 'task-copy' },
    task.deletedAt || widget
      ? h('span', { class: 'task-name', text: task.title })
      : h('button', { class: 'task-name', type: 'button', title: '编辑任务', on: { click: () => openTaskDialog(task.id) } }, task.title),
    sub.length ? h('div', { class: 'task-sub' }, sub) : null);
  const metas = [];
  if (task.due) metas.push(h('span', { class: `meta${overdue ? ' danger' : ''}`, title: `截止 ${shortDate(task.due)}` }, icon('i-calendar'), dateDescription(task)));
  if (task.reminder !== null) {
    const missed = task.reminderState === 'missed';
    metas.push(h('span', { class: `meta${missed ? ' danger' : ''}`, title: missed ? '这次提醒已错过' : '提醒时间' }, icon('i-bell'), missed ? '提醒已错过' : reminderLabel(task.reminder)));
  }
  if (task.repeat !== 'none') metas.push(h('span', { class: 'meta', title: '重复任务' }, icon('i-repeat'), task.repeat === 'daily' ? '每天' : '每周'));
  if (task.priority === 'high' && !widget) metas.push(h('span', { class: 'meta', title: '高优先级' }, icon('i-flag'), '高'));
  const meta = h('div', { class: 'task-meta' }, metas);
  const actions = [];
  if (task.deletedAt) {
    actions.push(h('button', { class: 'icon-button', type: 'button', title: '恢复任务', 'aria-label': `恢复：${task.title}`, on: { click: () => restoreTask(task) } }, icon('i-restore')));
    actions.push(h('button', { class: 'icon-button', type: 'button', title: '彻底删除', 'aria-label': `彻底删除：${task.title}`, on: { click: () => purgeTask(task) } }, icon('i-trash')));
  } else if (!widget) {
    actions.push(h('button', { class: 'icon-button', type: 'button', title: '移至回收站', 'aria-label': `移至回收站：${task.title}`, on: { click: () => trashTask(task) } }, icon('i-trash')));
  }
  row.append(copy);
  if (!compact) {
    row.append(meta);
    if (actions.length) row.append(h('div', { class: 'row-actions' }, actions));
  }
  return row;
}

function groupNode(title, tasks, { className = '', widget = false, compact = false } = {}) {
  return h('section', { class: `group ${className}`.trim() },
    h('h2', {}, title, h('span', { class: 'n', text: String(tasks.length) })),
    h('ul', { class: 'tasks' }, tasks.map(task => taskRow(task, { widget, compact }))));
}

function emptyNode(title, copy, action = null) {
  return h('section', { class: 'empty', 'aria-live': 'polite' },
    h('strong', { text: title }),
    copy ? h('p', { text: copy }) : null,
    action);
}

function isTodayTask(task) {
  if (task.due && task.due <= state.today) return true;
  if (task.repeat !== 'daily') return false;
  const previous = task.generatedFrom && state.tasks.find(item => item.id === task.generatedFrom);
  const todayStart = Date.parse(`${state.today}T00:00:00`);
  return !(previous && previous.doneAt >= todayStart);
}

function groupsForView(tasks, { includeDailyToday = false } = {}) {
  const today = state.today;
  const isDailyToday = task => includeDailyToday && task.repeat === 'daily' && isTodayTask(task);
  const overdue = tasks.filter(task => task.due && task.due < today && !isDailyToday(task)).sort(sortOpen);
  const dueToday = tasks.filter(task => task.due === today || isDailyToday(task)).sort(sortOpen);
  const later = tasks.filter(task => task.due && task.due > today && !isDailyToday(task)).sort((a, b) => a.due.localeCompare(b.due) || sortOpen(a, b));
  const undated = tasks.filter(task => !task.due).sort(sortOpen);
  return { overdue, dueToday, later, undated };
}

function mainGroups(tasks) {
  const { overdue, dueToday, later, undated } = groupsForView(tasks, { includeDailyToday: view.type === 'today' });
  const nodes = [];
  if (view.type === 'inbox') {
    if (undated.length) nodes.push(groupNode('未安排日期', undated));
    else nodes.push(emptyNode('收件箱是空的', '没有日期的任务会先放在这里。'));
    return nodes;
  }
  if (view.type === 'upcoming') {
    const byDay = new Map();
    for (const task of later) {
      if (!byDay.has(task.due)) byDay.set(task.due, []);
      byDay.get(task.due).push(task);
    }
    if (!byDay.size) nodes.push(emptyNode('之后没有到期任务', '需要安排的任务可以随时添加日期。'));
    for (const [day, items] of byDay) {
      const diff = dayDiff(day);
      const label = diff === 1 ? '明天' : `${WEEKDAYS[dateParts(day).weekday] === '日' ? '周日' : `周${WEEKDAYS[dateParts(day).weekday]}`} · ${shortDate(day)}`;
      nodes.push(groupNode(label, items.sort(sortOpen)));
    }
    return nodes;
  }
  if (view.type === 'completed') {
    const done = state.tasks.filter(task => !task.deletedAt && task.doneAt).sort((a, b) => b.doneAt - a.doneAt);
    if (!done.length) return [emptyNode('还没有完成记录', '完成的任务会留在这里。')];
    const todayStart = Date.parse(`${state.today}T00:00:00`);
    const todayDone = done.filter(task => task.doneAt >= todayStart);
    const earlier = done.filter(task => task.doneAt < todayStart);
    if (todayDone.length) nodes.push(groupNode('今天完成', todayDone.map(task => ({ ...task, doneAt: task.doneAt }))));
    if (earlier.length) nodes.push(groupNode('更早', earlier));
    return nodes;
  }
  if (view.type === 'trash') {
    const deleted = state.tasks.filter(task => task.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);
    return deleted.length ? [groupNode('回收站', deleted)] : [emptyNode('回收站是空的', '删除的任务会先放在这里，可以随时恢复。')];
  }
  if (view.type === 'missed') {
    const missed = missedTasks();
    return missed.length ? [groupNode('错过的提醒', missed)] : [emptyNode('没有错过的提醒', '应用运行时到点的提醒会显示系统通知。')];
  }
  if (view.type === 'settings') return [];
  if (view.type === 'today') {
    if (overdue.length) nodes.push(groupNode('已逾期', overdue, { className: 'overdue' }));
    if (dueToday.length) nodes.push(groupNode('今天到期', dueToday));
    const todayStart = Date.parse(`${state.today}T00:00:00`);
    const doneToday = state.tasks
      .filter(task => !task.deletedAt && task.doneAt && task.doneAt >= todayStart)
      .sort((a, b) => b.doneAt - a.doneAt);
    if (doneToday.length) nodes.push(groupNode('今天完成', doneToday, { className: 'completed-group', compact: true }));
    if (!nodes.length) nodes.push(emptyNode('今天没有待办', '在这里添加待办，日期会自动设为今天。'));
    return nodes;
  }
  if (overdue.length) nodes.push(groupNode('已逾期', overdue, { className: 'overdue' }));
  if (dueToday.length) nodes.push(groupNode('今天到期', dueToday));
  if (later.length) nodes.push(groupNode('之后', later));
  if (undated.length) nodes.push(groupNode('未安排日期', undated));
  if (!nodes.length) nodes.push(emptyNode('没有未完成的待办', '需要做的事可以先记到收件箱。'));
  return nodes;
}

function taskListForView() {
  const open = openTasks();
  if (view.type === 'today') return open.filter(isTodayTask);
  if (view.type === 'inbox') return open.filter(task => !task.due);
  if (view.type === 'upcoming') return open.filter(task => task.due && task.due > state.today);
  if (view.type === 'list') return open.filter(task => task.listId === view.id);
  if (view.type === 'all') return open;
  return [];
}

function calendarTasks(day) {
  return state.tasks
    .filter(task => !task.deletedAt && task.due === day)
    .sort((a, b) => Number(Boolean(a.doneAt)) - Number(Boolean(b.doneAt))
      || (a.doneAt && b.doneAt ? b.doneAt - a.doneAt : sortOpen(a, b)));
}

function ensureCalendar() {
  if (calendarCursor && calendarSelected) return;
  const { y, m } = dateParts(state.today);
  calendarCursor = { y, m };
  calendarSelected = state.today;
}

function selectCalendarDay(day) {
  calendarSelected = day;
  const { y, m } = dateParts(day);
  calendarCursor = { y, m };
  render();
}

function shiftCalendarMonth(delta) {
  const next = new Date(Date.UTC(calendarCursor.y, calendarCursor.m - 1 + delta, 1));
  calendarCursor = { y: next.getUTCFullYear(), m: next.getUTCMonth() + 1 };
  const last = new Date(Date.UTC(calendarCursor.y, calendarCursor.m, 0)).getUTCDate();
  const { d } = dateParts(calendarSelected);
  calendarSelected = `${calendarCursor.y}-${pad(calendarCursor.m)}-${pad(Math.min(d, last))}`;
  render();
}

function calendarChip(task) {
  return h('button', {
    class: `cal-task${task.doneAt ? ' done' : ''}`,
    type: 'button',
    title: task.title,
    on: {
      click: event => {
        event.stopPropagation();
        openTaskDialog(task.id);
      },
    },
  }, h('span', { class: 'cal-dot' }), h('span', { class: 'cal-chip-text', text: task.title }));
}

async function calendarQuickAdd(form, day) {
  const input = form.querySelector('input');
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  try {
    await act({ type: 'add', task: { title, due: day } }, { quiet: true });
    showToast(`已添加到 ${shortDate(day)}`);
  } catch (error) {
    showToast(error.message || '添加失败，请再试一次。', { error: true });
  }
}

function renderCalendar() {
  ensureCalendar();
  const { y, m } = calendarCursor;
  const { m: selectedMonth, d: selectedDay, weekday: selectedWeekday } = dateParts(calendarSelected);
  const first = `${y}-${pad(m)}-01`;
  const lead = (dateParts(first).weekday + 6) % 7;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cellCount = Math.ceil((lead + daysInMonth) / 7) * 7;
  const monthOpen = openTasks().filter(task => task.due?.startsWith(`${y}-${pad(m)}-`)).length;

  const toolbar = h('div', { class: 'calendar-toolbar' },
    h('button', { class: 'icon-button', type: 'button', title: '上个月', 'aria-label': '上个月', on: { click: () => shiftCalendarMonth(-1) } }, icon('i-chevron-left')),
    h('strong', { class: 'calendar-month', text: `${y} 年 ${m} 月` }),
    h('button', { class: 'icon-button', type: 'button', title: '下个月', 'aria-label': '下个月', on: { click: () => shiftCalendarMonth(1) } }, icon('i-chevron-right')),
    h('button', { class: 'text-button calendar-today-button', type: 'button', text: '回到今天', on: { click: () => { calendarSelected = state.today; const now = dateParts(state.today); calendarCursor = { y: now.y, m: now.m }; render(); } } }),
    h('span', { class: 'calendar-month-count', text: `${monthOpen} 项待办` }));

  const weekdays = h('div', { class: 'calendar-weekdays', 'aria-hidden': 'true' },
    ['一', '二', '三', '四', '五', '六', '日'].map(label => h('span', { text: `周${label}` })));

  const cells = [];
  for (let i = 0; i < cellCount; i += 1) {
    const day = addDays(first, i - lead);
    const parts = dateParts(day);
    const outside = parts.m !== m;
    const dayTasks = calendarTasks(day);
    const openCount = dayTasks.filter(task => !task.doneAt).length;
    const shown = dayTasks.slice(0, 2);
    cells.push(h('div', {
      class: `cal-cell${outside ? ' outside' : ''}${day === state.today ? ' today' : ''}${day === calendarSelected ? ' selected' : ''}`,
      role: 'gridcell',
      dataset: { day },
      on: { click: () => selectCalendarDay(day) },
    },
    h('button', {
      class: 'cal-day',
      type: 'button',
      title: `${shortDate(day)}，${openCount} 项待办`,
      'aria-label': `${shortDate(day)}，${openCount} 项待办`,
      on: { click: event => { event.stopPropagation(); selectCalendarDay(day); } },
    }, String(parts.d)),
    h('div', { class: 'cal-tasks' },
      shown.map(task => calendarChip(task)),
      dayTasks.length > shown.length ? h('span', { class: 'cal-more', text: `+${dayTasks.length - shown.length}` }) : null)));
  }
  const grid = h('div', { class: 'calendar-grid', role: 'grid', 'aria-label': `${y} 年 ${m} 月日历` }, cells);

  const selectedTasks = calendarTasks(calendarSelected);
  const openSelected = selectedTasks.filter(task => !task.doneAt).length;
  const doneSelected = selectedTasks.length - openSelected;
  const countText = openSelected
    ? `${openSelected} 项待办${doneSelected ? ` · ${doneSelected} 项完成` : ''}`
    : doneSelected ? `${doneSelected} 项已完成` : '暂无待办';
  const panel = h('section', { class: 'cal-day-panel', 'aria-label': '选中日期的任务' },
    h('header', { class: 'cal-panel-head' },
      h('div', { class: 'cal-panel-date' },
        h('strong', {}, `${selectedMonth} 月 ${selectedDay} 日`,
          calendarSelected === state.today ? h('span', { class: 'cal-today-tag', text: '今天' }) : null),
        h('span', { text: `星期${WEEKDAYS[selectedWeekday]}` })),
      h('span', { class: 'cal-panel-count', text: countText })),
    selectedTasks.length
      ? h('ul', { class: 'tasks' }, selectedTasks.map(task => taskRow(task)))
      : h('p', { class: 'cal-empty', text: '这一天还没有待办。' }),
    h('form', {
      class: 'composer cal-quick',
      autocomplete: 'off',
      on: { submit: event => { event.preventDefault(); void calendarQuickAdd(event.currentTarget, calendarSelected); } },
    },
    icon('i-plus'),
    h('input', { type: 'text', maxlength: '160', placeholder: `添加到 ${selectedMonth} 月 ${selectedDay} 日`, 'aria-label': `添加到 ${selectedMonth} 月 ${selectedDay} 日` }),
    h('button', { class: 'icon-button', type: 'button', title: '添加详细任务', 'aria-label': '添加详细任务', on: { click: () => openTaskDialog(null, calendarSelected) } }, icon('i-calendar')),
    h('button', { class: 'button primary', type: 'submit', text: '添加' })));

  byId('calendar-view').replaceChildren(toolbar, h('div', { class: 'calendar-sheet' }, weekdays, grid), panel);
}

function reviewStats() {
  const days = [];
  for (let i = 6; i >= 0; i -= 1) days.push(addDays(state.today, -i));
  const previous = [];
  for (let i = 13; i >= 7; i -= 1) previous.push(addDays(state.today, -i));
  const done = state.tasks.filter(task => !task.deletedAt && task.doneAt);
  const countOn = day => done.filter(task => localDayOf(new Date(task.doneAt)) === day).length;
  const counts = days.map(countOn);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const previousTotal = previous.reduce((sum, day) => sum + countOn(day), 0);
  const dueDone = done.filter(task => task.due && days.includes(localDayOf(new Date(task.doneAt))));
  const onTime = dueDone.filter(task => localDayOf(new Date(task.doneAt)) <= task.due).length;
  const rate = dueDone.length ? Math.round((onTime / dueDone.length) * 100) : null;
  const todayDone = counts[counts.length - 1];
  const todayOpen = openTasks().filter(isTodayTask).length;
  return {
    days: days.map((day, index) => ({
      day,
      count: counts[index],
      label: index === days.length - 1 ? '今天' : `周${WEEKDAYS[dateParts(day).weekday]}`,
    })),
    total,
    previousTotal,
    difference: total - previousTotal,
    rate,
    onTime,
    dueTotal: dueDone.length,
    todayDone,
    todayOpen,
  };
}

function reviewNote(stats) {
  if (!stats.previousTotal) return stats.total ? '前 7 天没有完成记录' : '还没有完成记录';
  if (!stats.difference) return '与前 7 天持平';
  return stats.difference > 0 ? `较前 7 天 +${stats.difference} 项` : `较前 7 天 ${stats.difference} 项`;
}

function reviewSummary(stats) {
  if (!stats.total) return '过去 7 天还没有完成记录。完成第一项后，这里会开始形成趋势。';
  const trend = stats.difference > 0
    ? `比前 7 天多完成 ${stats.difference} 项`
    : stats.difference < 0 ? `比前 7 天少完成 ${-stats.difference} 项` : '与前 7 天持平';
  const rate = stats.rate === null ? '' : `，带日期的任务按时完成率 ${stats.rate}%`;
  return `过去 7 天完成了 ${stats.total} 项，${trend}${rate}。今天已完成 ${stats.todayDone} 项${stats.todayOpen ? `，还有 ${stats.todayOpen} 项待办` : '，待办已清空'}。`;
}

function reviewCard(iconName, label, value, unit, note, className = '') {
  return h('article', { class: `review-card ${className}`.trim() },
    h('div', { class: 'review-card-label' }, icon(iconName), h('span', { text: label })),
    h('strong', { class: 'review-value' }, value, unit ? h('small', { text: unit }) : null),
    h('p', { class: 'review-note', text: note }));
}

function renderReview() {
  const stats = reviewStats();
  const cards = h('div', { class: 'review-cards' },
    reviewCard('i-check', '近 7 天完成', String(stats.total), '项', reviewNote(stats), 'feature'),
    reviewCard('i-clock', '按时完成率', stats.rate === null ? '—' : String(stats.rate), stats.rate === null ? '' : '%',
      stats.dueTotal ? `${stats.onTime} / ${stats.dueTotal} 项按时` : '没有带日期的完成记录'),
    reviewCard('i-today', '今天完成', String(stats.todayDone), '项',
      stats.todayOpen ? `还有 ${stats.todayOpen} 项待办` : '今天的待办已清空'));

  const insight = h('div', { class: 'review-insight' },
    h('span', { class: 'review-insight-icon' }, icon('i-flame')),
    h('div', {}, h('strong', { text: '近期小结' }), h('p', { text: reviewSummary(stats) })));

  const max = Math.max(1, ...stats.days.map(day => day.count));
  const chartLabel = stats.days.map(day => `${day.label} ${day.count} 项`).join('，');
  const trend = h('section', { class: 'review-trend' },
    h('header', { class: 'review-trend-head' },
      h('h2', { text: '近 7 天完成趋势' }),
      h('span', { text: '按完成时间统计' })),
    h('div', { class: 'trend-chart', role: 'img', 'aria-label': `近 7 天完成趋势：${chartLabel}` },
      h('div', { class: 'trend-gridlines', 'aria-hidden': 'true' }),
      h('div', { class: 'trend-cols' }, stats.days.map((day, index) => {
        const level = day.count === 0 ? 0 : Math.max(1, Math.round((day.count / max) * 10));
        return h('div', { class: 'trend-col' },
          h('span', { class: `trend-count${day.count ? '' : ' muted'}`, text: String(day.count) }),
          h('div', { class: 'trend-track' },
            h('div', { class: `trend-bar h${level}${index === stats.days.length - 1 ? ' today' : ''}` })),
          h('span', { class: 'trend-day', text: day.label }));
      }))));

  byId('review-view').replaceChildren(cards, insight, trend);
}

function searchResults() {
  const query = searchQuery.trim().toLocaleLowerCase();
  if (!query) return [];
  return state.tasks
    .filter(task => !task.deletedAt)
    .filter(task => `${task.title}\n${task.notes}\n${listName(task.listId) ?? ''}`.toLocaleLowerCase().includes(query))
    .sort((a, b) => Number(Boolean(a.doneAt)) - Number(Boolean(b.doneAt)) || sortOpen(a, b));
}

function viewTitle() {
  if (searchOpen) return '搜索';
  switch (view.type) {
    case 'inbox': return '收件箱';
    case 'calendar': return '日历';
    case 'upcoming': return '即将到期';
    case 'all': return '全部待办';
    case 'completed': return '已完成';
    case 'review': return '复盘';
    case 'trash': return '回收站';
    case 'settings': return '设置';
    case 'missed': return '错过的提醒';
    case 'list': return currentList()?.name ?? '清单';
    default: return '今天';
  }
}

function summaryText(tasks) {
  if (searchOpen) return `找到 ${tasks.length} 项`;
  const overdue = tasks.filter(task => task.due && task.due < state.today).length;
  switch (view.type) {
    case 'today':
      if (!tasks.length) return '今天没有待办';
      return `共 ${tasks.length} 项待办${overdue ? `，其中 ${overdue} 项已逾期` : ''}`;
    case 'inbox': return `${tasks.length} 项还没有安排日期`;
    case 'calendar': {
      ensureCalendar();
      const { y, m } = calendarCursor;
      const monthOpen = openTasks().filter(task => task.due?.startsWith(`${y}-${pad(m)}-`)).length;
      return `${y} 年 ${m} 月 · ${monthOpen} 项待办`;
    }
    case 'upcoming': return `${tasks.length} 项将在之后到期`;
    case 'completed': return `${state.tasks.filter(task => !task.deletedAt && task.doneAt).length} 项已完成`;
    case 'review': return '近 7 天的完成情况与趋势';
    case 'trash': return `${state.tasks.filter(task => task.deletedAt).length} 项已删除，可恢复`;
    case 'missed': return `${missedTasks().length} 项提醒已错过`;
    case 'settings': return '外观、桌面组件与本地备份';
    case 'list': return `${tasks.length} 项待办`;
    default: return `${tasks.length} 项待办`;
  }
}

function render() {
  if (!state) return;
  applyTheme();
  if (mode === 'widget') {
    renderWidget();
    return;
  }
  const tasks = searchOpen ? searchResults() : taskListForView();
  byId('page-head').classList.toggle('compact-head', view.type === 'calendar' || view.type === 'review');
  byId('main-date').textContent = dateHeadline();
  byId('page-title').textContent = viewTitle();
  byId('main-summary').textContent = summaryText(tasks);
  byId('today-count').textContent = String(countOpen(isTodayTask));
  byId('inbox-count').textContent = String(countOpen(task => !task.due));
  byId('edit-list').hidden = view.type !== 'list';
  renderLists();
  renderNavigation();
  const quick = byId('main-quick');
  const canAdd = !searchOpen && ['today', 'inbox', 'upcoming', 'all', 'list'].includes(view.type);
  quick.hidden = !canAdd;
  byId('search-bar').hidden = !searchOpen;
  byId('search-input').hidden = false;
  const settings = byId('settings-view');
  settings.hidden = view.type !== 'settings' || searchOpen;
  byId('presets').hidden = view.type !== 'settings' || searchOpen;
  const calendarView = byId('calendar-view');
  const reviewView = byId('review-view');
  calendarView.hidden = searchOpen || view.type !== 'calendar';
  reviewView.hidden = searchOpen || view.type !== 'review';
  if (!calendarView.hidden) renderCalendar();
  if (!reviewView.hidden) renderReview();
  const groups = byId('main-groups');
  groups.replaceChildren(...(searchOpen
    ? (tasks.length ? [groupNode('搜索结果', tasks)] : [emptyNode('没有找到任务', '试试其他关键词，或检查清单名称。')])
    : mainGroups(tasks)));
  groups.hidden = !searchOpen && (view.type === 'settings' || view.type === 'calendar' || view.type === 'review');
  const missed = missedTasks();
  byId('main-missed').hidden = !missed.length || searchOpen || view.type === 'missed';
  byId('main-missed-text').textContent = `有 ${missed.length} 项提醒是在应用未运行时错过的`;
  syncSettings();
  byId('main-load').hidden = true;
  byId('main-content').hidden = false;
  if (pendingFocus) {
    const row = document.querySelector(`[data-task-id="${CSS.escape(pendingFocus)}"] .task-toggle`);
    pendingFocus = null;
    row?.focus();
  }
}

function renderNavigation() {
  for (const button of document.querySelectorAll('[data-view]')) {
    const target = button.dataset.view;
    const selected = !searchOpen && (view.type === target || (view.type === 'list' && target === `list:${view.id}`));
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function renderLists() {
  const container = byId('custom-lists');
  const nodes = state.lists.map(list => {
    const count = countOpen(task => task.listId === list.id);
    return h('li', {},
      h('button', {
        type: 'button',
        dataset: { view: `list:${list.id}` },
        'aria-current': !searchOpen && view.type === 'list' && view.id === list.id ? 'page' : null,
        on: { click: () => setView('list', list.id) },
      }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', { class: 'nav-label', text: list.name }), h('span', { class: 'count', text: count ? String(count) : '' })));
  });
  container.replaceChildren(...nodes);
}

function renderWidget() {
  byId('widget-date').textContent = shortDate(state.today);
  byId('widget-load').hidden = true;
  byId('widget-content').hidden = false;
  const open = openTasks();
  const { overdue, dueToday, later, undated } = groupsForView(open, { includeDailyToday: !widgetShowAll });
  byId('widget-title').textContent = widgetShowAll ? '全部' : '今天';
  byId('widget-all').setAttribute('aria-pressed', String(widgetShowAll));
  const nodes = [];
  if (overdue.length) nodes.push(groupNode('已逾期', overdue, { className: 'overdue', widget: true }));
  if (dueToday.length) nodes.push(groupNode('今天到期', dueToday, { widget: true }));
  if (widgetShowAll && later.length) nodes.push(groupNode('之后', later, { widget: true }));
  if (widgetShowAll && undated.length) nodes.push(groupNode('未安排日期', undated, { widget: true }));
  if (!nodes.length) nodes.push(emptyNode(widgetShowAll ? '没有未完成的待办' : '今天没有待办', '在下面添加一项。'));
  const count = widgetShowAll ? open.length : overdue.length + dueToday.length;
  byId('widget-groups').replaceChildren(...nodes);
  byId('widget-count').textContent = count ? `${count} 项待办` : '';
  const missed = missedTasks().length;
  byId('widget-missed').hidden = !missed;
  byId('widget-missed-text').textContent = `${missed} 项提醒已错过`;
  byId('widget-shell').classList.toggle('is-transparent', state.settings.widgetTransparent);
  byId('transparent-widget').setAttribute('aria-pressed', String(state.settings.widgetTransparent));
  byId('pin-widget').setAttribute('aria-pressed', String(state.settings.topmost));
  if (pendingFocus) {
    const row = byId('widget-groups').querySelector(`[data-task-id="${CSS.escape(pendingFocus)}"] .task-toggle`);
    pendingFocus = null;
    row?.focus();
  }
}

function syncSettings() {
  const preset = `${state.settings.role}-${state.settings.tone}`;
  for (const input of document.querySelectorAll('input[name="preset"]')) input.checked = input.value === preset;
  byId('setting-widget-transparent').checked = state.settings.widgetTransparent;
  byId('mist').checked = !!state.settings.mist;
  for (const input of document.querySelectorAll('input[name="mist-opacity"]')) input.checked = Number(input.value) === state.settings.mistOpacity;
  byId('setting-topmost').checked = state.settings.topmost;
  byId('setting-launch-at-login').checked = state.settings.launchAtLogin;
}

function setView(type, id = null) {
  searchOpen = false;
  view = { type, id };
  byId('search-input').value = '';
  searchQuery = '';
  render();
}

function openSearch() {
  searchOpen = true;
  byId('search-bar').hidden = false;
  render();
  byId('search-input').focus();
}

function closeSearch() {
  searchOpen = false;
  searchQuery = '';
  byId('search-input').value = '';
  render();
  byId('work').focus?.();
}

async function toggleTask(task) {
  pendingFocus = task.id;
  try {
    if (task.doneAt) {
      await act({ type: 'undo', id: task.id });
      showToast('已撤销完成');
      return;
    }
    const next = await act({ type: 'complete', id: task.id });
    const successor = next.tasks.find(row => row.generatedFrom === task.id && !row.doneAt && !row.deletedAt);
    showToast(successor ? `已完成，下一次在 ${dueLabel(successor.due)}` : '已完成', {
      undo: async () => { try { await act({ type: 'undo', id: task.id }); showToast('已撤销完成'); } catch { /* error shown */ } },
    });
  } catch {
    pendingFocus = null;
    render();
  }
}

async function trashTask(task) {
  try {
    await act({ type: 'trash', id: task.id });
    showToast('已移至回收站', { undo: async () => { try { await act({ type: 'restore', id: task.id }); showToast('已恢复'); } catch { /* error shown */ } } });
  } catch { /* error shown */ }
}

async function restoreTask(task) {
  try {
    await act({ type: 'restore', id: task.id });
    showToast('已恢复');
  } catch { /* error shown */ }
}

function purgeTask(task) {
  confirmAction({
    title: '彻底删除这项待办？',
    copy: `“${task.title}”会从回收站永久移除，无法恢复。`,
    button: '彻底删除',
    destructive: true,
    run: async () => {
      await act({ type: 'purge', id: task.id }, { quiet: true });
      showToast('已彻底删除');
    },
  }).catch(() => {});
}

function confirmAction({ title, copy, button = '确认', destructive = false, run }) {
  return new Promise(resolve => {
    const dialog = byId('confirm-dialog');
    const form = byId('confirm-form');
    const submit = byId('confirm-button');
    byId('confirm-title').textContent = title;
    byId('confirm-copy').textContent = copy;
    submit.textContent = button;
    submit.className = `button ${destructive ? 'destructive' : 'primary'}`;
    showError(byId('confirm-error'), '');
    let busy = false;
    const onSubmit = async event => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      submit.disabled = true;
      try {
        await run();
        dialog.close();
      } catch (error) {
        showError(byId('confirm-error'), error.message || '操作失败，请再试一次。');
      } finally {
        busy = false;
        submit.disabled = false;
      }
    };
    const onClose = () => {
      form.removeEventListener('submit', onSubmit);
      dialog.removeEventListener('close', onClose);
      resolve(true);
    };
    form.addEventListener('submit', onSubmit);
    dialog.addEventListener('close', onClose);
    dialog.showModal();
    submit.focus();
  });
}

function openTaskDialog(id = null, defaultDue = null) {
  editingId = id;
  const task = id ? state.tasks.find(row => row.id === id) : null;
  if (id && (!task || task.deletedAt)) { showToast('这个任务已不可编辑。', { error: true }); return; }
  byId('task-dialog-title').textContent = task ? '编辑待办' : '添加待办';
  byId('save-task').textContent = task ? '保存' : '添加';
  byId('trash-task').hidden = !task;
  const select = byId('task-list');
  select.replaceChildren(h('option', { value: '', text: '收件箱（无清单）' }), ...state.lists.map(list => h('option', { value: list.id, text: list.name })));
  byId('task-title').value = task?.title ?? '';
  byId('task-notes').value = task?.notes ?? '';
  select.value = task?.listId ?? (view.type === 'list' ? view.id : '');
  byId('task-priority').value = task?.priority ?? 'normal';
  byId('task-due').value = task?.due ?? defaultDue ?? (view.type === 'today' && !task ? state.today : '');
  byId('task-reminder').value = task?.reminder ? toLocalInput(task.reminder) : '';
  byId('task-repeat').value = task?.repeat ?? 'none';
  showError(byId('task-error'), '');
  byId('task-dialog').showModal();
  byId('task-title').focus();
}

function closeTaskDialog() {
  byId('task-dialog').close();
  editingId = null;
}

async function submitTask(event) {
  event.preventDefault();
  const title = byId('task-title').value.trim();
  if (!title) { showError(byId('task-error'), '请输入任务标题。'); byId('task-title').focus(); return; }
  const due = byId('task-due').value || null;
  const repeat = byId('task-repeat').value;
  if (repeat !== 'none' && !due) { showError(byId('task-error'), '重复任务需要设置到期日期。'); byId('task-due').focus(); return; }
  const reminderValue = byId('task-reminder').value;
  const reminder = reminderValue ? new Date(reminderValue).getTime() : null;
  if (reminder !== null && !Number.isFinite(reminder)) { showError(byId('task-error'), '提醒时间无效。'); return; }
  const task = {
    title,
    notes: byId('task-notes').value,
    listId: byId('task-list').value || null,
    priority: byId('task-priority').value,
    due,
    reminder,
    repeat,
  };
  const save = byId('save-task');
  save.disabled = true;
  try {
    if (editingId) {
      await act({ type: 'edit', id: editingId, task }, { quiet: true });
      showToast('已保存');
    } else {
      await act({ type: 'add', task }, { quiet: true });
      showToast('已添加');
    }
    closeTaskDialog();
  } catch (error) {
    showError(byId('task-error'), error.message || '保存失败，请再试一次。');
  } finally {
    save.disabled = false;
  }
}

async function trashFromDialog() {
  if (!editingId) return;
  const id = editingId;
  try {
    await act({ type: 'trash', id }, { quiet: true });
    closeTaskDialog();
    showToast('已移至回收站', { undo: async () => { try { await act({ type: 'restore', id }); showToast('已恢复'); } catch { /* error shown */ } } });
  } catch (error) {
    showError(byId('task-error'), error.message || '操作失败，请再试一次。');
  }
}

function openListDialog(id = null) {
  listEditingId = id;
  const list = id ? state.lists.find(row => row.id === id) : null;
  if (id && !list) return;
  byId('list-dialog-title').textContent = list ? '编辑清单' : '新建清单';
  byId('list-name').value = list?.name ?? '';
  byId('delete-list').hidden = !list;
  showError(byId('list-error'), '');
  byId('list-dialog').showModal();
  byId('list-name').focus();
}

async function submitList(event) {
  event.preventDefault();
  const name = byId('list-name').value.trim();
  if (!name) { showError(byId('list-error'), '请输入清单名称。'); return; }
  try {
    if (listEditingId) {
      await act({ type: 'edit-list', id: listEditingId, name }, { quiet: true });
      showToast('已保存清单');
    } else {
      const before = new Set(state.lists.map(list => list.id));
      const next = await act({ type: 'add-list', name }, { quiet: true });
      const created = next.lists.find(list => !before.has(list.id));
      showToast('已新建清单');
      if (created) view = { type: 'list', id: created.id };
    }
    byId('list-dialog').close();
    listEditingId = null;
    render();
  } catch (error) {
    showError(byId('list-error'), error.message || '保存失败，请再试一次。');
  }
}

function deleteCurrentList() {
  const list = state.lists.find(row => row.id === listEditingId);
  if (!list) return;
  const count = state.tasks.filter(task => task.listId === list.id && !task.deletedAt).length;
  byId('list-dialog').close();
  confirmAction({
    title: `删除清单“${list.name}”？`,
    copy: count ? `清单中的 ${count} 项任务会移到收件箱，不会被删除。` : '这个清单是空的，可以放心删除。',
    button: '删除清单',
    destructive: true,
    run: async () => {
      await act({ type: 'delete-list', id: list.id }, { quiet: true });
      if (view.type === 'list' && view.id === list.id) view = { type: 'inbox', id: null };
      listEditingId = null;
      render();
      showToast('已删除清单');
    },
  }).catch(() => {});
}

async function quickAdd(form) {
  const widget = mode === 'widget';
  const input = byId(widget ? 'widget-quick-title' : 'main-quick-title');
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  const task = { title, due: widget || view.type === 'today' ? localDayOf(new Date()) : null };
  if (!widget && view.type === 'list') task.listId = view.id;
  try {
    await act({ type: 'add', task }, { quiet: true });
    input.value = '';
    showToast(task.due ? '已加入今天' : task.listId ? '已加入清单，未设置日期' : '已加入收件箱');
  } catch (error) {
    showToast(error.message || '添加失败，请再试一次。', { error: true });
  }
}

async function updateSettings(settings) {
  try {
    await act({ type: 'settings', settings }, { quiet: true });
  } catch (error) {
    syncSettings();
    showToast(error.message || '设置未能保存', { error: true });
  }
}

async function runBackup(kind) {
  const buttons = [byId('export-backup'), byId('import-backup')];
  for (const button of buttons) button.disabled = true;
  try {
    const result = await api.backup(kind);
    if (result?.message) showToast(result.message, { error: !result.ok });
  } catch (error) {
    showToast(error.message || '未能完成备份操作', { error: true });
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

function bind() {
  for (const button of document.querySelectorAll('[data-view]')) {
    button.addEventListener('click', () => {
      const target = button.dataset.view;
      if (target.startsWith('list:')) setView('list', target.slice(5));
      else setView(target);
    });
  }
  byId('open-search').addEventListener('click', openSearch);
  byId('search-input').addEventListener('input', event => {
    searchQuery = event.target.value;
    render();
  });
  byId('main-quick').addEventListener('submit', event => {
    event.preventDefault();
    void quickAdd(event.currentTarget);
  });
  byId('widget-quick').addEventListener('submit', event => {
    event.preventDefault();
    void quickAdd(event.currentTarget);
  });
  const syncButton = byId('sync-now');
  syncButton.onclick = async () => {
    syncButton.disabled = true;
    const label = syncButton.querySelector('span');
    label.textContent = '正在同步…';
    try {
      let result = await api.cloud('refresh');
      let decisions=[];
      while(result.conflicts?.length){
        const choices=await ShiyanConflict.choose(result.conflicts,'这台电脑');
        if(!choices)return;
        decisions=choices.concat(decisions);
        result=await api.cloud('resolve',decisions);
      }
      if (result.error) throw Error(result.error);
      showToast('已同步');
    } catch (error) {
      showToast(error.message.replace(/^Error invoking remote method .*?: Error: /, ''), {error:true});
    } finally {
      syncButton.disabled = false;
      label.textContent = '立即同步';
    }
  };
  byId('add-details').addEventListener('click', () => openTaskDialog(null));
  byId('add-list').addEventListener('click', () => openListDialog(null));
  byId('edit-list').addEventListener('click', () => { if (currentList()) openListDialog(currentList().id); });
  byId('open-widget').addEventListener('click', () => { void api.window('widget'); });
  byId('widget-all').addEventListener('click', () => {
    widgetShowAll = !widgetShowAll;
    byId('widget-scroll').scrollTop = 0;
    renderWidget();
  });
  byId('transparent-widget').addEventListener('click', () => { void updateSettings({ widgetTransparent: !state.settings.widgetTransparent }); });
  byId('pin-widget').addEventListener('click', () => { void updateSettings({ topmost: !state.settings.topmost }); });
  byId('hide-widget').addEventListener('click', () => { void api.window('hide'); });
  byId('open-main').addEventListener('click', () => { void api.window('main'); });
  byId('show-missed').addEventListener('click', () => setView('missed'));
  byId('clear-main-missed').addEventListener('click', () => { act({ type: 'clear-missed' }).catch(() => {}); });
  byId('clear-widget-missed').addEventListener('click', () => { act({ type: 'clear-missed' }).catch(() => {}); });
  byId('presets').addEventListener('change', event => {
    if (event.target.name !== 'preset') return;
    const [role, tone] = event.target.value.split('-');
    void updateSettings({ role, tone });
  });
  byId('setting-widget-transparent').addEventListener('change', event => { void updateSettings({ widgetTransparent: event.target.checked }); });
  byId('mist').addEventListener('change', event => { void updateSettings({ mist: event.target.checked }); });
  byId('mist-opacity').addEventListener('change', event => { void updateSettings({ mistOpacity: Number(event.target.value) }); });
  const accountForm = byId('account-form');
  const accountStatus = byId('cloud-status');
  async function accountAction(action) {
    const password = byId('account-password');
    const name = byId('account-name');
    const controls = [...accountForm.elements, byId('cloud-off')];
    controls.forEach(control => control.disabled = true);
    try {
      const result = await api.cloud(action, {username:name.value.trim(),password:password.value});
      if(action !== 'status') password.value = '';
      accountForm.hidden = result.enabled && !result.error;
      byId('cloud-off').hidden = !result.enabled;
      byId('account-hint').textContent = result.enabled ? '当前账号 · ' + result.username : '两端登录同一账号，待办自动更新。首次登录会合并这台电脑上的待办。';
      accountStatus.textContent = result.error || (result.enabled ? '已开启自动同步' : '当前仅保存在本机');
    } catch(e) { accountStatus.textContent = e.message; }
    finally { controls.forEach(control => control.disabled = false); }
  }
  accountForm.onsubmit = event => {
    event.preventDefault();
    void accountAction(event.submitter?.value === 'register' ? 'register' : 'login');
  };
  byId('cloud-off').onclick = () => accountAction('logout');
  void accountAction('status');
  byId('setting-topmost').addEventListener('change', event => { void updateSettings({ topmost: event.target.checked }); });
  byId('setting-launch-at-login').addEventListener('change', event => { void updateSettings({ launchAtLogin: event.target.checked }); });
  byId('export-backup').addEventListener('click', () => { void runBackup('export'); });
  byId('import-backup').addEventListener('click', () => { void runBackup('import'); });
  byId('task-form').addEventListener('submit', event => { void submitTask(event); });
  byId('trash-task').addEventListener('click', () => { void trashFromDialog(); });
  byId('list-form').addEventListener('submit', event => { void submitList(event); });
  byId('delete-list').addEventListener('click', deleteCurrentList);
  byId('toast-close').addEventListener('click', hideToast);
  byId('toast-undo').addEventListener('click', () => {
    const handler = toastHandler;
    hideToast();
    if (handler) void handler();
  });
  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => byId(button.dataset.close).close());
  }
  document.addEventListener('keydown', event => {
    if (mode !== 'main') return;
    if (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (searchOpen) closeSearch(); else openSearch();
    } else if (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'n') {
      event.preventDefault();
      if (!byId('task-dialog').open) openTaskDialog(null, view.type === 'calendar' ? calendarSelected : null);
    } else if (event.key === 'Escape' && searchOpen && !byId('task-dialog').open && !byId('confirm-dialog').open) {
      closeSearch();
    }
  });
  byId('task-dialog').addEventListener('close', () => { editingId = null; });
  byId('list-dialog').addEventListener('close', () => { listEditingId = null; });
}

function showLoadError(error) {
  const load = byId(mode === 'widget' ? 'widget-load' : 'main-load');
  load.replaceChildren(
    h('strong', { text: '无法打开待办' }),
    h('p', { text: error?.message || '本地数据暂时不可用。' }),
    h('button', {
      class: 'button secondary',
      type: 'button',
      on: {
        click: async () => {
          try {
            applyState(await api.get());
            subscribe();
          } catch { /* keep error visible */ }
        },
      },
    }, '重试'));
}

function subscribe() {
  api.subscribe(next => applyState(next));
}

async function init() {
  if (mode === 'widget') {
    byId('widget-shell').hidden = false;
  } else {
    byId('main-shell').hidden = false;
  }
  try {
    state = await api.get();
  } catch (error) {
    showLoadError(error);
    return;
  }
  bind();
  subscribe();
  applyTheme();
  render();
}

init().catch(error => showLoadError(error));
