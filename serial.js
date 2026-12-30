// Runs in its own process: talks to the Arduino over USB and hands scans to server.js.
// Because it is separate, a slow USB port or slow driver load can never slow down the website.
let SerialPort, ReadlineParser;
try { ({ SerialPort } = require('serialport')); ({ ReadlineParser } = require('@serialport/parser-readline')); }
catch (e) { console.log('serialport not installed - simulate mode only.'); process.exit(10); }

let port = null, timer = null;
const say = on => { if (process.send) process.send({ type: 'status', on }); };
const again = () => { say(false); if (!timer) timer = setTimeout(() => { timer = null; connect(); }, 5000); };

function connect() {
  const p = port = new SerialPort({ path: process.env.COM || 'COM3', baudRate: 9600 }, err => {
    if (err) { console.log(`Arduino not connected (${err.message}). Trying again in 5 seconds - check the USB cable and COM port.`); again(); }
  });
  p.on('error', e => console.log('Serial error: ' + e.message));
  p.on('open', () => { console.log('Arduino connected'); say(true); });
  p.on('close', () => { console.log('Arduino disconnected'); again(); });
  p.pipe(new ReadlineParser({ delimiter: '\n' })).on('data', line => {
    line = line.trim();
    if (line.startsWith('SCAN:')) process.send({ type: 'scan', uid: line.slice(5) });
  });
}
process.on('message', m => { if (m.type === 'res' && port && port.isOpen) port.write(m.line); });
process.on('disconnect', () => process.exit());
connect();
