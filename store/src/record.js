// Records the Chrome Web Store promo video (1280×720) with headless Chrome — no other tools needed.
// The real extension script runs inside the sample site; the mouse is a real (protocol) mouse.
//   node store/src/serve.js    (in another terminal)
//   node store/src/record.js   -> store/bluffy-bee-promo.mp4 (or .webm if this Chrome can't encode MP4)
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:5180/store/src/';
const FRAMES = path.join(__dirname, 'frames');
const W = 1280, H = 720;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

async function main() {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'bluffy-rec-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9334', '--hide-scrollbars', '--force-device-scale-factor=1', '--autoplay-policy=no-user-gesture-required', `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:9334/json/list')).json()).find((t) => t.type === 'page'); } catch { await sleep(200); } }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let id = 0; const pending = new Map(); const frames = [];
    const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, (m) => (m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result))); ws.send(JSON.stringify({ id: i, method, params })); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === 'Page.screencastFrame') {
        frames.push({ data: m.params.data, t: m.params.metadata.timestamp });
        send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
      }
    });
    const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: BASE + 'video.html' });
    for (let i = 0; i < 100 && !(await js('document.readyState === "complete" && document.body.dataset.ready === "1"')); i++) await sleep(100);
    await js('document.fonts.ready.then(() => true)');

    // ---- mouse helpers
    let pos = { x: 1000, y: 60 };
    const put = async (p) => { pos = p; await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await js(`cursor(${p.x}, ${p.y})`); };
    const move = async (to, ms = 900) => {
      const from = pos, start = Date.now();
      for (;;) {
        const k = Math.min(1, (Date.now() - start) / ms), e = ease(k);
        await put({ x: Math.round(from.x + (to.x - from.x) * e), y: Math.round(from.y + (to.y - from.y) * e) });
        if (k >= 1) break;
        await sleep(12);
      }
    };
    const click = async (real = true) => {
      if (real) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      }
      await js(`ripple(${pos.x}, ${pos.y})`);
    };
    const at = (expr) => js(expr);
    await put(pos);

    // ---- timeline (~28 s)
    await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
    await sleep(2400);
    await js("show('intro', false)"); await sleep(600);

    await js("cap('Click the bee to start.')");
    await move(await at('extPoint()'), 1000); await sleep(250);
    await click(false); await js("extOn(); toast('Bluffy Bee on · Esc to exit')"); await sleep(1300);

    await js("toast(null); cap('Hover text: font, weight, size, line height, spacing.')");
    await move(await at("point('h1', 0.22, 0.3)"), 1000); await sleep(1100);
    await move(await at("point('h1', 0.5, 0.75)"), 800); await sleep(1600);

    await js("cap('See what changes on hover.')");
    await move(await at("point('.btn', 0.06, 0.5)"), 900); await sleep(2800);

    await js("cap('Size, padding, radius, fill, stroke and effects.')");
    await move({ x: 1080, y: 650 }, 500);
    await js('scrollSite(300)'); await sleep(900);
    await move(await at("point('.card:nth-child(2)', 0.6, 0.975)"), 900); await sleep(3000);

    await js("cap('Gutters and margins, drawn on the page.')");
    await move(await at("point('gap', 0, 0.45)"), 900); await sleep(2600);

    await js("cap('Click to pin. Copy any value or image.')");
    await move(await at("point('.card:nth-child(1) img', 0.55, 0.45)"), 900); await sleep(1000);
    await click(true); await sleep(900);
    await move(await at("uiPoint('.ib.primary')"), 800); await sleep(300);
    await click(false); await js("toast('Image copied · 1200 × 1200 PNG', true)"); await sleep(2400);

    await js("cap(''); show('outro', true)"); await sleep(3200);
    await send('Page.stopScreencast'); await sleep(300);

    // ---- save frames
    fs.mkdirSync(FRAMES, { recursive: true });
    for (const f of fs.readdirSync(FRAMES)) fs.rmSync(path.join(FRAMES, f), { force: true });
    const t0 = frames[0].t;
    const list = frames.map((f, i) => { const name = `f${String(i).padStart(5, '0')}.jpg`; fs.writeFileSync(path.join(FRAMES, name), Buffer.from(f.data, 'base64')); return { f: name, t: +(f.t - t0).toFixed(4) }; });
    fs.writeFileSync(path.join(FRAMES, 'list.json'), JSON.stringify(list));
    console.log(`captured ${frames.length} frames over ${list[list.length - 1].t.toFixed(1)} s`);

    // ---- encode in Chrome
    await send('Page.navigate', { url: BASE + 'encode.html' });
    for (let i = 0; i < 100 && !(await js('document.readyState === "complete" && document.body.dataset.ready === "1"')); i++) await sleep(100);
    const out = await js('encode()');
    const ext = out.type.startsWith('video/mp4') ? 'mp4' : 'webm';
    const file = path.join(__dirname, '..', `bluffy-bee-promo.${ext}`);
    fs.writeFileSync(file, Buffer.from(out.data, 'base64'));
    console.log(`wrote ${path.basename(file)} (${out.type}, ${out.seconds.toFixed(1)} s, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`);
    ws.close();
  } finally {
    chrome.kill();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
