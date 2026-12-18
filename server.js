// EV battery dashboard server
// Connects to the MQTT broker exactly like the ESP32 does (TLS on port 2890),
// keeps the latest data in memory and streams it to every browser with Server-Sent Events.
// The MQTT password never leaves this server.

const http = require('http');
const fs = require('fs');
const path = require('path');
const mqtt = require('mqtt');

// ---- load .env (no extra dependency) ----
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch (e) { /* no .env file: use real environment variables */ }

const MQTT_URL = process.env.MQTT_URL || 'mqtts://turin.iotserver.uz:2890';
const MQTT_USER = process.env.MQTT_USER || '';
const MQTT_PASS = process.env.MQTT_PASS || '';
const PREFIX = (process.env.TOPIC_PREFIX || 'ev/bms01').replace(/\/$/, '');
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const PORT = Number(process.env.PORT) || 3000;
const MAX_HISTORY = 900; // 900 points x 2 s = 30 minutes

// ---- state ----
const state = { broker: 'connecting', device: null, last: null, lastAt: 0, history: [] };
const clients = new Set();

function broadcast(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
function setBroker(s) { state.broker = s; broadcast('broker', s); console.log('[MQTT]', s); }

// ---- MQTT ----
const client = mqtt.connect(MQTT_URL, {
  username: MQTT_USER,
  password: MQTT_PASS,
  clientId: 'ev-dashboard-' + Math.random().toString(16).slice(2, 8),
  rejectUnauthorized: false, // same as net.setInsecure() on the ESP32
  reconnectPeriod: 5000,
  connectTimeout: 10000,
});

client.on('connect', () => { setBroker('connected'); client.subscribe(PREFIX + '/#'); });
client.on('reconnect', () => setBroker('reconnecting'));
client.on('close', () => { if (state.broker === 'connected') setBroker('disconnected'); });
client.on('error', (e) => console.log('[MQTT] error:', e.message));

client.on('message', (topic, payload) => {
  const sub = topic.slice(PREFIX.length + 1);
  const text = payload.toString();
  if (sub === 'status') {
    state.device = text;
    broadcast('status', text);
    return;
  }
  if (sub !== 'telemetry' && sub !== 'state') return;
  let d;
  try { d = JSON.parse(text); } catch { return; }
  // "state" is retained: use it only to fill the first view before live telemetry arrives
  if (sub === 'state' && state.last) return;
  const point = { t: Date.now(), ...d };
  state.last = point;
  state.lastAt = point.t;
  if (sub === 'telemetry') {
    state.history.push(point);
    if (state.history.length > MAX_HISTORY) state.history.shift();
  }
  broadcast('telemetry', point);
});

// ---- HTTP ----
function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 2000) req.destroy(); });
    req.on('end', () => resolve(b));
  });
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify({ ...state, prefix: PREFIX, controls: !!ADMIN_KEY })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (url.pathname === '/api/latest') return json(res, 200, { broker: state.broker, device: state.device, last: state.last });

  if (url.pathname === '/api/cmd' && req.method === 'POST') {
    if (!ADMIN_KEY) return json(res, 403, { error: 'Remote control is disabled on this server' });
    if (req.headers['x-admin-key'] !== ADMIN_KEY) return json(res, 401, { error: 'Wrong admin key' });
    let cmd;
    try { cmd = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'Invalid JSON' }); }
    // only pass the fields the firmware understands
    const out = {};
    if (cmd.mode === 'AUTO' || cmd.mode === 'MANUAL') out.mode = cmd.mode;
    if (typeof cmd.cooler === 'boolean') out.cooler = cmd.cooler;
    if (typeof cmd.maxTemp === 'number') out.maxTemp = Math.min(60, Math.max(15, cmd.maxTemp));
    if (typeof cmd.mute === 'boolean') out.mute = cmd.mute;
    if (!Object.keys(out).length) return json(res, 400, { error: 'No valid command fields' });
    if (!client.connected) return json(res, 503, { error: 'Broker not connected' });
    client.publish(PREFIX + '/cmd', JSON.stringify(out));
    console.log('[CMD]', JSON.stringify(out));
    return json(res, 200, { sent: out });
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }

  res.writeHead(404); res.end('Not found');
});

// keep SSE connections alive through proxies
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20000);

server.listen(PORT, () => console.log(`Dashboard on http://localhost:${PORT}  (broker ${MQTT_URL}, topics ${PREFIX}/#)`));
