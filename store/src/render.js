// Renders the Chrome Web Store images with headless Chrome over the DevTools protocol.
// A real mouse move is sent before pinning, so :hover states are measured like in real use.
//   node store/src/serve.js   (in another terminal)
//   node store/src/render.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:5180/store/src/';
const OUT = path.join(__dirname, '..');
const JOBS = [
  ['shot.html?n=1', 'screenshot-1-element.png', 1280, 800],
  ['shot.html?n=2', 'screenshot-2-text.png', 1280, 800],
  ['shot.html?n=3', 'screenshot-3-spacing.png', 1280, 800],
  ['shot.html?n=4', 'screenshot-4-hover.png', 1280, 800],
  ['shot.html?n=5', 'screenshot-5-copy.png', 1280, 800],
  ['marquee.html', 'promo-marquee-1400x560.png', 1400, 560],
  ['promo-small.html', 'promo-small-440x280.png', 440, 280, true],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'bluffy-render-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', '--hide-scrollbars', '--force-device-scale-factor=1', `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((t) => t.type === 'page'); } catch { await sleep(200); } }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let id = 0; const pending = new Map();
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
    const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, (m) => (m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result))); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

    for (const [url, file, w, h, still] of JOBS) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await send('Page.navigate', { url: BASE + url });
      for (let i = 0; i < 100 && !(await evalJs('document.readyState === "complete" && document.body && document.body.dataset.ready === "1"')); i++) await sleep(100);
      await evalJs('document.fonts.ready.then(() => true)');
      if (!still) {
        const p = await evalJs('window.prep()');
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
        await sleep(700); // let hover transitions finish
        await evalJs('window.pin()');
        await sleep(900);
      }
      const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
      fs.writeFileSync(path.join(OUT, file), Buffer.from(shot.data, 'base64'));
      console.log('wrote', file);
    }
    ws.close();
  } finally {
    chrome.kill();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
