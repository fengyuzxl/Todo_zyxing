'use strict';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const slots = new Map();
let titles = new Map();
let queue = [];
let lastExchange = -Infinity;
let compactTimer;

function setTask(el, id) {
  el.taskId = id;
  el.querySelector('.plan').textContent = titles.get(id);
}

function drift(el, first) {
  const lane = Number(el.dataset.lane);
  const distance = innerWidth + el.offsetWidth + 24;
  const duration = distance / (lane === 1 ? 47 : 56) * 1000;
  const frames = Array.from({length:13}, (_, i) => ({
    transform: 'translate(' + (innerWidth + 12 - distance * i / 12) + 'px,' +
      Math.sin(i * Math.PI / 2) * 9 + 'px)'
  }));
  const animation = el.animate(frames, duration);
  if (first) animation.currentTime = duration * (lane === 1 ? .35 : .68);
  animation.onfinish = () => {
    if (slots.get(lane) !== el) return;
    // Exchange titles only when the traveling cloud is completely off screen.
    const pair = slots.get(0);
    // Two lanes may finish almost together. Leave enough time to read the main title.
    if (performance.now() - lastExchange >= 7000) {
      queue.push(pair.taskId);
      setTask(pair, el.taskId);
      lastExchange = performance.now();
    } else {
      queue.push(el.taskId);
    }
    setTask(el, queue.shift());
    drift(el, false);
  };
}

function remove(lane, el) {
  el.getAnimations().forEach(a => { a.onfinish = null; a.cancel(); });
  el.remove();
  slots.delete(lane);
}

function render() {
  const count = Math.min(titles.size, innerHeight >= 590 ? 3 : innerHeight >= 400 ? 2 : 1);
  for (const [lane, el] of slots) {
    if (lane >= count || !titles.has(el.taskId)) remove(lane, el);
    else setTask(el, el.taskId);
  }
  const used = new Set([...slots.values()].map(el => el.taskId));
  queue = queue.filter(id => titles.has(id) && !used.has(id));
  const waiting = new Set(queue);
  for (const id of titles.keys()) if (!used.has(id) && !waiting.has(id)) queue.push(id);

  for (let lane = 0; lane < count; lane++) {
    if (slots.has(lane)) continue;
    const el = document.querySelector('template').content.firstElementChild.cloneNode(true);
    el.dataset.lane = lane;
    el.className = lane ? 'drift' : 'pair';
    setTask(el, queue.shift());
    document.body.append(el);
    slots.set(lane, el);
    if (!lane) continue;
    el.style.top = lane === 1 ? '10vh' : '44vh';
    if (reduceMotion.matches) el.style.left = lane === 1 ? '3vw' : 'calc(97vw - ' + el.offsetWidth + 'px)';
    else drift(el, true);
  }
  clearInterval(compactTimer);
  if (count === 1 && queue.length && !reduceMotion.matches) {
    compactTimer = setInterval(() => {
      const pair = slots.get(0);
      queue.push(pair.taskId);
      setTask(pair, queue.shift());
    }, 15000);
  }
}

function relayout() {
  for (const [lane, el] of slots) if (lane) remove(lane, el);
  render();
}
window.addEventListener('plans', e => {
  const { tasks, opacity } = JSON.parse(e.detail);
  document.documentElement.dataset.opacity = String(opacity);
  titles = new Map(tasks.map(t => [t.id, t.title]));
  render();
});
window.addEventListener('resize', relayout);
reduceMotion.addEventListener('change', relayout);
