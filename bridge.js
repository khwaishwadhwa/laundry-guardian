// Runs on the laptop that has the Arduino: passes tag scans to the ONLINE server and brings the reply back to the LCD/LED/buzzer.
// Needs in .env:  SERVER_URL=https://your-app.onrender.com   DEVICE_KEY=same secret as on Render   COM=COM3
const fs = require('fs'), path = require('path');
try { fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); }); } catch (e) {}
const URL_ = (process.env.SERVER_URL || '').replace(/\/+$/, ''), KEY = process.env.DEVICE_KEY || '';
if (!URL_ || !KEY) { console.log('Set SERVER_URL and DEVICE_KEY in the .env file first.'); process.exit(1); }
const { SerialPort } = require('serialport'), { ReadlineParser } = require('@serialport/parser-readline');

const call = (p, body) => fetch(URL_ + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-device-key': KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }).then(r => r.json());
let port = null, timer = null;
const again = () => { if (!timer) timer = setTimeout(() => { timer = null; connect(); }, 5000); };
function connect() {
  const p = port = new SerialPort({ path: process.env.COM || 'COM3', baudRate: 9600 }, err => { if (err) { console.log(`Arduino not connected (${err.message}). Trying again in 5 seconds...`); again(); } });
  p.on('error', e => console.log('Serial error: ' + e.message));
  p.on('open', () => { console.log('Arduino connected'); ping(); });
  p.on('close', () => { console.log('Arduino disconnected'); again(); });
  p.pipe(new ReadlineParser({ delimiter: '\n' })).on('data', async line => {
    line = line.trim(); if (!line.startsWith('SCAN:')) return;
    const uid = line.slice(5); console.log('Scan ' + uid);
    try { const r = await call('/api/device/scan', { uid }); p.write(`RES:${r.led}|${r.l1}|${r.l2}\n`); console.log(` -> ${r.l1} / ${r.l2}`); }
    catch (e) { console.log(' -> server not reachable: ' + e.message); p.write('RES:R|Server offline|No internet\n'); }
  });
}
// every 10 s: tells the server the Arduino is connected, and keeps the free Render service awake
const ping = () => call('/api/device/ping', { on: !!(port && port.isOpen) }).catch(e => console.log('Ping failed: ' + e.message));
setInterval(ping, 10000);
console.log('Bridge started -> ' + URL_); connect();
