// Cloud entry point (Render): restores the saved data from Upstash Redis, then starts the server.
const fs = require('fs'), path = require('path');
(async () => {
  const url = process.env.UPSTASH_REDIS_REST_URL, tok = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && tok) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body: JSON.stringify(['GET', 'lg-data']) });
      const j = await r.json();
      if (j.result) { fs.writeFileSync(path.join(__dirname, 'data.json'), j.result); console.log('Saved data restored from Upstash'); }
      else console.log('No saved data yet (first start)');
    } catch (e) { console.log('Could not reach Upstash: ' + e.message); }
  } else console.log('UPSTASH_* is not set: data will be lost whenever the server restarts.');
  require('./server.js');
})();
