// Laundry Guardian backend: Express + Server-Sent Events + Arduino USB serial bridge
// Run:  npm install  then  npm start   (Windows: set COM=COM5 && npm start)
const express = require('express'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const BASE = process.pkg ? path.dirname(process.execPath) : __dirname;   // where data.json and .env live
try { fs.readFileSync(path.join(BASE, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); }); } catch (e) {}
const hash = (p, salt) => crypto.scryptSync(p, salt, 32).toString('hex');
const mkUser = (username, password, role, uid) => { const salt = crypto.randomBytes(8).toString('hex'); return { username, salt, hash: hash(password, salt), role, uid }; };
const sessions = new Map();                      // session id -> username
const app = express();
app.set('trust proxy', 1);                       // behind Render's proxy: real client IP for the login rate limit
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const DB = path.join(BASE, 'data.json');
const NAMES = ['Submitted', 'Washing', 'Drying', 'Ready'];
const DEFAULT_MIN = [30, 90, 120];            // typical minutes spent in stage 0,1,2
let S = { bags: [], log: [], stats: [[], [], []], station: 1, unknown: null, users: [] };
try { S = { ...S, ...JSON.parse(fs.readFileSync(DB)) }; } catch (e) {}
// Online hosting: Render's free disk is wiped on every restart, so a copy of the data is also kept in Upstash Redis (free).
let rTimer = null;
function remoteSave() {
  const url = process.env.UPSTASH_REDIS_REST_URL, tok = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !tok) return;
  clearTimeout(rTimer);
  rTimer = setTimeout(() => fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body: JSON.stringify(['SET', 'lg-data', JSON.stringify(S)]) })
    .catch(e => console.log('Cloud save failed: ' + e.message)), 1000);
}
const save = () => { fs.writeFileSync(DB, JSON.stringify(S)); remoteSave(); };
S.bags.forEach(b => { if (b.collected) { b.collected = false; b.stage = 0; b.idle = true; delete b.code; b.lastCollected = b.lastCollected || Date.now(); } });   // old data: reset collected tags
if (!S.users.some(u => u.role === 'admin')) {     // first run: create the admin account
  const pw = process.env.ADMIN_PASS || crypto.randomBytes(5).toString('hex');
  S.users.push(mkUser((process.env.ADMIN_USER || 'admin').toLowerCase(), pw, 'admin'));
  save(); console.log(`Admin account created -> username: ${(process.env.ADMIN_USER || 'admin').toLowerCase()}  password: ${process.env.ADMIN_PASS ? '(from .env)' : pw}`);
}
// keep admin password in sync with .env, and add a demo student for first run
{ const an = (process.env.ADMIN_USER || 'admin').toLowerCase(), a = S.users.find(u => u.username === an && u.role === 'admin');
  if (a && process.env.ADMIN_PASS && hash(process.env.ADMIN_PASS, a.salt) !== a.hash) { a.hash = hash(process.env.ADMIN_PASS, a.salt); save(); console.log('Admin password updated from .env'); }
}
const avg = i => { const a = S.stats[i]; return a.length ? a.reduce((x, y) => x + y) / a.length : DEFAULT_MIN[i]; };
const log = (msg, type = 'info') => { S.log.unshift({ t: Date.now(), msg, type }); S.log.length = Math.min(S.log.length, 60); };

function view(b) {
  const mins = (Date.now() - b.last) / 6e4;
  const queue = S.bags.filter(x => x.stage < 3 && !x.collected && !x.idle).length;
  let rem = 0; for (let i = b.stage; i < 3; i++) rem += avg(i);
  rem *= 1 + 0.08 * queue;                     // workload factor
  const missing = !b.collected && !b.idle && b.stage < 3 && mins > 2 * avg(b.stage);
  return { ...b, rounds: (b.history || []).length, eta: b.stage < 3 && !b.idle ? Date.now() + rem * 6e4 : null,
           flag: missing ? `Possibly missing: no scan for ${Math.round(mins)} min` : b.flag };
}
const snapshot = u => {                          // each user only gets what they may see
  const a = u.role === 'admin';
  return { bags: S.bags.filter(b => a || b.uid === u.uid).map(b => { const v = view(b); if (a) delete v.code; return v; }),
           log: a ? S.log : [], station: S.station, unknown: a ? S.unknown : null, serial: serialOn || Date.now() - lastDevice < 25000, role: u.role, user: u.username, fullName: u.fullName };
};

function scan(uid) {
  uid = uid.toUpperCase().trim();
  const b = S.bags.find(x => x.uid === uid);
  console.log(`Scan: ${uid} -> ${b ? 'registered to ' + b.name : 'NOT registered'}`);
  let r;
  if (!b) { S.unknown = uid; log(`Unknown tag ${uid}`, 'bad'); r = { led: 'R', l1: 'Unknown tag', l2: uid.slice(0, 16) }; }
  else if (Date.now() - b.last < 4000 && b.scanned) { b.flag = 'Duplicate scan'; log(`${b.name}: duplicate scan`, 'bad'); r = { led: 'R', l1: b.name, l2: 'Duplicate scan' }; }
  else if (b.collected) { log(`${b.name}: already collected`, 'bad'); r = { led: 'R', l1: b.name, l2: 'Collected' }; }
  else if (b.stage === 3) { log(`${b.name}: waiting for pickup code`, 'info'); r = { led: 'G', l1: b.name, l2: 'Ready: show code' }; }
  else if (S.station !== b.stage + 1) {
    b.flag = `Wrong station: expected ${NAMES[b.stage + 1]}`; log(`${b.name}: ${b.flag}`, 'bad');
    r = { led: 'R', l1: b.name, l2: 'Wrong station' };
  } else {
    if (!b.idle) { S.stats[b.stage].push((Date.now() - b.last) / 6e4); S.stats[b.stage] = S.stats[b.stage].slice(-20); }
    b.idle = false; b.stage++; b.last = Date.now(); b.flag = ''; b.scanned = true; setTimeout(() => { b.scanned = false; }, 4000);
    if (b.stage === 3) b.code = String(Math.floor(1000 + Math.random() * 9000));
    log(`${b.name} (${b.room}) moved to ${NAMES[b.stage]}`, 'ok');
    r = { led: b.stage === 3 ? 'G' : 'Y', l1: b.name, l2: NAMES[b.stage] };
  }
  save(); push(); return r;
}

// ---- auth ----
const getUser = q => { const m = (q.headers.cookie || '').match(/sid=([a-f0-9]+)/); const n = m && sessions.get(m[1]); return n && S.users.find(u => u.username === n); };
const admin = (q, s, next) => { const u = getUser(q); if (!u) return s.status(401).json({ error: 'Login required' }); if (u.role !== 'admin') return s.status(403).json({ error: 'Admin only' }); next(); };
const tries = new Map();
app.post('/api/login', (q, s) => {
  const t = tries.get(q.ip) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 6e4) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 5) return s.status(429).json({ error: 'Too many attempts. Wait one minute.' });
  const u = S.users.find(x => x.username === String(q.body.username || '').toLowerCase());
  if (!u || hash(String(q.body.password || ''), u.salt) !== u.hash) { t.n++; tries.set(q.ip, t); return s.status(401).json({ error: 'Wrong username or password' }); }
  if (q.body.role && q.body.role !== u.role) return s.status(403).json({ error: u.role === 'admin' ? 'This is an admin account. Use the Admin login.' : 'This is a student account. Use the Student login.' });
  const sid = crypto.randomBytes(24).toString('hex'); sessions.set(sid, u.username);
  s.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${process.env.COOKIE_SECURE ? '; Secure' : ''}`);
  s.json({ username: u.username, role: u.role });
});
app.post('/api/logout', (q, s) => { const m = (q.headers.cookie || '').match(/sid=([a-f0-9]+)/); if (m) sessions.delete(m[1]); s.json({ ok: 1 }); });
app.post('/api/users', admin, (q, s) => {
  const { username, password, uid } = q.body;
  if (!username || !password || password.length < 6) return s.status(400).json({ error: 'Username and a 6+ character password are required' });
  const ex = S.users.find(x => x.username === username.toLowerCase());
  if (ex) {                                      // existing student -> reset password
    if (ex.role !== 'student') return s.status(400).json({ error: 'Cannot change this account' });
    ex.salt = crypto.randomBytes(8).toString('hex'); ex.hash = hash(String(password), ex.salt); save(); return s.json({ ok: 1, reset: true });
  }
  S.users.push(mkUser(username.toLowerCase(), password, 'student', (uid || '').toUpperCase())); save(); s.json({ ok: 1 });
});

// ---- student self sign-up (needs a Tag ID that the admin has registered) ----
app.post('/api/signup', (q, s) => {
  const { name, regno, room, phone, tag, password } = q.body || {};
  const k = 's' + q.ip, t = tries.get(k) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 6e4) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 8) return s.status(429).json({ error: 'Too many attempts. Wait one minute.' });
  const fail = m => { t.n++; tries.set(k, t); return s.status(400).json({ error: m }); };
  if (![name, regno, room, phone, tag, password].every(v => v && String(v).trim())) return fail('Please fill in all the details');
  const un = String(regno).trim().toLowerCase(), uid = String(tag).trim().toUpperCase();
  if (!/^[a-z0-9_-]{4,20}$/.test(un)) return fail('Registration number must be 4-20 letters or digits');
  if (!/^[0-9+ -]{8,15}$/.test(String(phone).trim())) return fail('Enter a valid phone number');
  if (String(password).length < 6) return fail('Password must be at least 6 characters');
  if (!S.bags.some(b => b.uid === uid)) return fail('Invalid Tag ID. Get your Tag ID from the hostel admin.');
  if (S.users.some(x => x.uid === uid)) return fail('An account already exists for this Tag ID.');
  if (S.users.some(x => x.username === un)) return fail('This registration number already has an account.');
  const u = mkUser(un, String(password), 'student', uid);
  Object.assign(u, { fullName: String(name).trim().slice(0, 60), room: String(room).trim().slice(0, 20), phone: String(phone).trim() });
  S.users.push(u); log(`New student account: ${u.fullName} (${un})`, 'ok'); save(); push();
  const sid = crypto.randomBytes(24).toString('hex'); sessions.set(sid, un);
  s.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${process.env.COOKIE_SECURE ? '; Secure' : ''}`);
  s.json({ ok: 1 });
});

// ---- change own password (students; the admin password lives in .env) ----
app.post('/api/password', (q, s) => {
  const u = getUser(q); if (!u) return s.status(401).json({ error: 'Login required' });
  if (u.role === 'admin') return s.status(400).json({ error: 'The admin password is set in the .env file (ADMIN_PASS). Change it there and restart the server.' });
  const { old, password } = q.body || {};
  if (hash(String(old || ''), u.salt) !== u.hash) return s.status(400).json({ error: 'Current password is wrong' });
  if (!password || String(password).length < 6) return s.status(400).json({ error: 'New password must be at least 6 characters' });
  u.salt = crypto.randomBytes(8).toString('hex'); u.hash = hash(String(password), u.salt); save(); s.json({ ok: 1 });
});

// ---- REST API ----
// ---- Arduino bridge (bridge.js on the laptop) talks to the online server with a secret device key ----
let lastDevice = 0;
const device = (q, s, next) => (process.env.DEVICE_KEY && q.headers['x-device-key'] === process.env.DEVICE_KEY) ? next() : s.status(403).json({ error: 'Bad device key' });
app.get('/health', (q, s) => s.send('ok'));
app.post('/api/device/ping', device, (q, s) => { lastDevice = q.body && q.body.on ? Date.now() : 0; s.json({ ok: 1 }); });
app.post('/api/device/scan', device, (q, s) => { lastDevice = Date.now(); s.json(scan(String((q.body && q.body.uid) || ''))); });

app.get('/api/state', (q, s) => { const u = getUser(q); u ? s.json(snapshot(u)) : s.status(401).json({ error: 'Login required' }); });
app.post('/api/scan', admin, (q, s) => s.json(scan(q.body.uid || '')));          // manual / simulated scan
app.post('/api/station', admin, (q, s) => { S.station = +q.body.station; push(); s.json({ ok: 1 }); });
app.post('/api/bags', admin, (q, s) => {
  const { uid, name, room } = q.body;
  if (!uid || !name) return s.status(400).json({ error: 'uid and name required' });
  S.bags.push({ uid: uid.toUpperCase(), name, room: room || '-', stage: 0, last: Date.now(), flag: '' });
  S.unknown = null; log(`Registered ${name} (${uid})`, 'ok'); save(); push(); s.json({ ok: 1 });
});
app.post('/api/pickup', admin, (q, s) => {
  const b = S.bags.find(x => x.uid === q.body.uid);
  if (b && b.stage === 3 && b.code === String(q.body.code)) {
    (b.history = b.history || []).push({ at: Date.now() });        // keep a record of this laundry round
    b.lastCollected = Date.now(); b.stage = 0; b.idle = true; b.collected = false; b.flag = ''; b.last = Date.now(); delete b.code;   // tag reset for the next laundry
    log(`${b.name}: collected. Tag reset for next laundry`, 'ok'); save(); push(); return s.json({ ok: true });
  }
  log(`Wrong pickup code attempt`, 'bad'); push(); s.json({ ok: false });
});
app.post('/api/bags/delete', admin, (q, s) => {          // remove a bag and the student account linked to its tag
  const uid = String(q.body.uid || '').toUpperCase(), b = S.bags.find(x => x.uid === uid);
  if (!b) return s.status(404).json({ error: 'Bag not found' });
  S.bags = S.bags.filter(x => x.uid !== uid);
  S.users = S.users.filter(u => !(u.role === 'student' && u.uid === uid));
  for (const [sid, name] of sessions) if (!S.users.some(u => u.username === name)) sessions.delete(sid);
  log(`Deleted bag ${b.name} (${uid})`, 'bad'); save(); push(); s.json({ ok: 1 });
});
app.post('/api/reset', admin, (q, s) => { S.bags.forEach(b => { b.stage = 0; b.last = Date.now(); b.flag = ''; b.collected = false; b.idle = false; delete b.code; }); S.log = []; save(); push(); s.json({ ok: 1 }); });

// ---- live updates (SSE) ----
const clients = new Map();
app.get('/api/events', (q, s) => {
  const u = getUser(q); if (!u) return s.status(401).end();
  s.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); s.flushHeaders();
  clients.set(s, u); q.on('close', () => clients.delete(s));
});
function push() { clients.forEach((u, c) => c.write(`data: ${JSON.stringify(snapshot(u))}\n\n`)); }
setInterval(push, 15000);

// ---- Arduino over USB: handled by serial.js in a separate process, so it can never slow the website ----
let serialOn = false;
function startSerial() {
  const child = require('child_process').fork(path.join(__dirname, 'serial.js'), [], { env: { ...process.env, COM: process.env.COM || 'COM3' } });
  child.on('message', m => {
    if (m.type === 'status') { if (serialOn !== m.on) { serialOn = m.on; push(); } }
    else if (m.type === 'scan') { const r = scan(m.uid); child.send({ type: 'res', line: `RES:${r.led}|${r.l1}|${r.l2}\n` }); }
  });
  child.on('exit', code => { serialOn = false; push(); if (code !== 10) setTimeout(startSerial, 3000); });   // 10 = driver not installed
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Laundry Guardian running -> http://localhost:${PORT}   (website ready in ${Math.round(process.uptime() * 1000)} ms)`);
  Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).forEach(i => console.log(`Team on same Wi-Fi can open -> http://${i.address}:${PORT}`));
  if (!process.env.NO_SERIAL && !process.env.RENDER) startSerial();   // in the cloud there is no USB port: bridge.js on the laptop is used instead
});
