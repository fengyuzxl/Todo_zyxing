const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../app/store.cjs');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyan-renderer-'));
const appDir = path.resolve(__dirname, '../app');
const store = createStore(profile);
process.on('exit', () => fs.rmSync(profile, { recursive: true, force: true }));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit());
const bridge = `
  (function(){
    const listeners = new Set();
    const channel = new BroadcastChannel('shiyan-renderer-preview');
    channel.onmessage = () => window.todo.get().then(state => listeners.forEach(fn => fn(state)));
    async function request(url, data) {
      const response = await fetch(url, data === undefined ? undefined : {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result;
    }
    window.todo = {
      get: () => request('/state'),
      act: async data => {const state = await request('/act', data);channel.postMessage('state');return state;},
      backup: async () => ({ok:false,message:'浏览器测试仅用于验证界面，备份需在桌面应用操作。'}),
      window: async action => {
        if (action === 'widget') window.open('/?view=widget','shiyan-renderer-widget');
        if (action === 'main') window.open('/?view=main','shiyan-renderer-main');
        if (action === 'hide') window.close();
      },
      subscribe: listener => {listeners.add(listener);return () => listeners.delete(listener);},
    };
  })();`;

const allowed = { '/ui.js': ['ui.js', 'text/javascript'], '/ui.css': ['ui.css', 'text/css'] };
function send(response, code, type, body) {
  response.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}
function json(response, code, data) { send(response, code, 'application/json', JSON.stringify(data)); }
const server = http.createServer(async (request, response) => {
  if (!['127.0.0.1:4328', 'localhost:4328'].includes(request.headers.host)) { response.writeHead(403).end(); return; }
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (request.method === 'GET') {
      if (pathname === '/') {
        const html = fs.readFileSync(path.join(appDir, 'ui.html'), 'utf8')
          .replace("default-src 'none';", "default-src 'none'; connect-src 'self'; frame-src 'self';")
          .replace(/<head>/i, '<head><script src="/preview-bridge.js"></script>');
        send(response, 200, 'text/html', html);
      } else if (pathname === '/preview-bridge.js') send(response, 200, 'text/javascript', bridge);
      else if (pathname === '/state') json(response, 200, store.snapshot());
      else if (Object.hasOwn(allowed, pathname)) {
        const [file, contentType] = allowed[pathname];
        send(response, 200, contentType, fs.readFileSync(path.join(appDir, file), 'utf8'));
      } else response.writeHead(404).end();
      return;
    }
    if (request.method !== 'POST' || pathname !== '/act' || request.headers['content-type'] !== 'application/json') { response.writeHead(405).end(); return; }
    let content = '';
    for await (const chunk of request) {
      content += chunk;
      if (content.length > 16_384) throw new Error('测试请求太大。');
    }
    json(response, 200, store.dispatch(JSON.parse(content)));
  } catch (error) { json(response, 400, { error: error.message }); }
});
server.listen(4328, '127.0.0.1', () => console.log('Temporary renderer fixture ready'));
