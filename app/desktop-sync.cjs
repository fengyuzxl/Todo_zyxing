'use strict';
const fs = require('node:fs');
const path = require('node:path');
const sync = require('./cloud-sync.js');
const hosted = require('./managed-realtime.js');
const {validateState, createStore} = require('./store.cjs');

const validName = name => typeof name === 'string' && /^[a-z0-9_]{3,32}$/.test(name);
function accountState(directory) {
  const file = path.join(directory, 'account-state.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}
function workspace(directory, config) {
  if (!config.first || config.username === config.first) return directory;
  if (config.username && !validName(config.username)) throw Error('账号存储记录无效');
  return path.join(directory, 'workspaces', config.username ? 'user-' + config.username : 'guest');
}
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file + '.new', JSON.stringify(value), {mode:0o600});
  fs.renameSync(file + '.new', file);
}

module.exports = function desktopSync(directory, store, storage, changed, fetchRequest, roomChanged, switchStore) {
  let config = accountState(directory), error = '', room = '', timer, pending, queued = false, changing = false;
  let conflicts=[];
  function setRoom(next) { if (room !== next) { room = next; roomChanged(next); } }
  function save(next) { atomic(path.join(directory, 'account-state.json'), next); config = next; }
  function status() { return {enabled:!!config.secret, username:config.username || '', active:!!pending, last:config.last || 0, error, room, conflicts}; }
  function current() { const {tasks,lists} = store.snapshot(); return {tasks,lists}; }
  function token() { return storage.decryptString(Buffer.from(config.secret, 'base64')); }
  function schedule() {
    if (!config.secret || changing) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (pending) queued = true; else void run(); }, 200);
  }
  async function rpc(method, request, session) {
    const headers = {'Content-Type':'application/json', apikey:hosted.apiKey};
    if (session) headers['X-Shiyan-Session'] = session;
    const response = await fetchRequest(hosted.rpc + method, {method:'POST', redirect:'error',
      signal:AbortSignal.timeout(20000), headers, body:JSON.stringify({request})});
    if (response.status === 401 || response.status === 403) throw Error('登录已过期，请重新登录');
    if (!response.ok) throw Error('暂时无法连接同步服务（' + response.status + '）');
    const result = await response.json();
    if (result.error) throw Error(result.error);
    return result;
  }
  async function exchange(choices) {
    error = '';
    try {
      const session = token();
      await sync.exchange({
        choices,
        read:() => ({base:config.base || sync.blank(), current:current()}),
        request:async payload => {
          const result = await rpc('shiyan_account_sync', payload, session);
          if (payload.op === 'read') setRoom(result.room);
          return result;
        },
        validate:data => validateState({...store.snapshot(), ...data}),
        accept:(next, base) => {
          if (!sync.equal(current(), next)) { store.replaceSynced(next); changed(); }
          save({...config, base, last:Date.now()});
        }
      });
      conflicts=[];
    } catch (e) { error=e.message; conflicts=e.conflicts || []; }
  }
  async function run(choices=[]) {
    if (!pending && config.secret && !changing) {
      pending = exchange(choices).finally(() => { pending = null; if (queued) { queued = false; schedule(); } });
    }
    await pending;
    return status();
  }
  const cursor = name => path.join(directory, 'workspaces', 'user-' + name, 'checkpoint.json');
  async function configure(action, credentials) {
    if (action === 'status') return status();
    if (action === 'refresh' || action === 'resolve') {
      if (changing) throw Error('正在切换账号，请稍后再试');
      if (!config.secret) throw Error('请先在「设置 → 拾焰账号」登录');
      if(action==='resolve'){
        const user=config.username;
        if(pending)await pending;
        if(config.username!==user||changing)throw Error('账号已切换，请重新同步');
        return run(Array.isArray(credentials)?credentials:[]);
      }
      return run();
    }
    if (action === 'signal') { schedule(); return status(); }
    if (!['register','login','logout'].includes(action)) throw Error('未知账号操作');
    if (changing) throw Error('正在处理上一次账号操作');
    changing = true;
    try {
      clearTimeout(timer);
      await pending;
      if (action === 'logout') {
        if (!config.secret) return status();
        await rpc('shiyan_account', {action}, token());
        atomic(cursor(config.username), {base:config.base,last:config.last});
        const next = {first:config.first};
        const guest = createStore(workspace(directory, next));
        save(next); store = guest;
      } else {
        const name = String(credentials?.username || '').trim().toLowerCase();
        if (!validName(name)) throw Error('账号需为 3–32 位字母、数字或下划线');
        if (config.username && config.username !== name) throw Error('请先退出当前账号');
        if (!storage.isEncryptionAvailable()) throw Error('系统密钥存储不可用');
        const result = await rpc('shiyan_account', {action, username:name, password:credentials.password});
        if (result.username !== name || !/^a1:[a-f0-9]{64}$/.test(result.session)) throw Error('登录结果无效');
        const saved = config.username === name ? config : fs.existsSync(cursor(name)) ? JSON.parse(fs.readFileSync(cursor(name),'utf8')) : {};
        const next = {username:name, first:config.first || name, base:saved.base || sync.blank(),
          last:saved.last || 0, secret:storage.encryptString(result.session).toString('base64')};
        if (!config.first) store.exportTo(path.join(directory,'before-account-' + Date.now() + '.json'));
        const accountStore = createStore(workspace(directory,next));
        save(next); store = accountStore;
      }
      error = ''; conflicts=[]; setRoom(''); switchStore(store); changed();
    } finally { changing = false; }
    return run();
  }
  return {configure, run, schedule};
};
module.exports.storeDirectory = directory => workspace(directory, accountState(directory));
