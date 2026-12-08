'use strict';
const ShiyanHosted = (() => {
  const origin = 'https://vnlgknvjefcjcfluqnun.supabase.co';
  const apiKey = 'sb_publishable_8Fx64t7T3gXFqOqIrpifzg_47POVvxj';
  function watch(onChange) {
    let room = '', socket, heartbeat, retry, delay = 1000;
    function disconnect() {
      clearInterval(heartbeat);
      clearTimeout(retry);
      if (socket) { socket.onclose = null; socket.close(); socket = null; }
    }
    function connect() {
      const ws = new WebSocket(origin.replace('https:', 'wss:') + '/realtime/v1/websocket?apikey=' + apiKey + '&vsn=1.0.0');
      socket = ws;
      const topic = 'realtime:shiyan-' + room;
      let ref = 0, lastReply = Date.now();
      function send(channel, event, payload) {
        ws.send(JSON.stringify({topic:channel, event, payload, ref:String(++ref)}));
      }
      ws.onopen = () => {
        if (ws !== socket) return;
        send(topic, 'phx_join', {config:{broadcast:{self:false,ack:false},presence:{enabled:false},postgres_changes:[],private:false}});
        heartbeat = setInterval(() => {
          if (Date.now() - lastReply > 55000) { ws.close(); return; }
          if (ws.readyState === WebSocket.OPEN) send('phoenix','heartbeat',{});
        }, 20000);
      };
      ws.onmessage = ({data}) => {
        if (ws !== socket) return;
        let frame;
        try { frame = JSON.parse(data); } catch { return; }
        if (frame.event === 'phx_reply') {
          lastReply = Date.now();
          if (frame.topic === topic && frame.ref === '1') {
            if (frame.payload?.status !== 'ok') { ws.close(); return; }
            delay = 1000;
            onChange(); // Catch anything committed between the first read and subscription.
          }
        } else if (frame.topic === topic && frame.event === 'broadcast' && frame.payload?.event === 'changed') {
          onChange();
        } else if (frame.event === 'phx_error' || frame.event === 'phx_close') {
          ws.close();
        }
      };
      ws.onclose = () => {
        if (socket !== ws) return;
        socket = null;
        clearInterval(heartbeat);
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      };
    }
    return next => {
      next = typeof next === 'string' && /^[a-f0-9-]{36}$/i.test(next) ? next : '';
      if (room === next) return;
      disconnect(); room = next; delay = 1000;
      if (room) connect();
    };
  }
  return {rpc:origin + '/rest/v1/rpc/', apiKey, watch};
})();
if (typeof module !== 'undefined') module.exports = ShiyanHosted;
