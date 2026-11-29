'use strict';

// Bluffy Bee service worker.
// - Clicking the toolbar bee (or Alt+Shift+I) injects the inspector into the
//   current tab and toggles it.
// - Copy image: when a site blocks other pages from reading its images, the
//   inspector asks this worker to fetch that one image. That only works after
//   the user grants the OPTIONAL "read images on all sites" permission in
//   permission.html. Nothing is ever sent anywhere; bytes go straight back to
//   the tab that asked.
//
// Hardening
// - Only messages from this extension's own content script are accepted
//   (no externally_connectable, sender.id checked, strict message shapes).
// - Image fetches never send cookies, only reach public http(s) hosts (no
//   localhost / private / link-local networks, also after redirects), only
//   return raster image types and are capped in size.

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_URL_LENGTH = 4096;
const FETCH_TIMEOUT_MS = 15000;

async function toggleIn(tab) {
  if (!tab || typeof tab.id !== 'number') return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'bluffy:toggle' });
  } catch {
    // Browser-protected page (chrome://, Web Store, PDF viewer…). Flash a hint.
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#F24822' });
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    await chrome.action.setTitle({ tabId: tab.id, title: 'Bluffy Bee can’t run on this page' });
    setTimeout(() => chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {}), 1500);
  }
}

chrome.action.onClicked.addListener(toggleIn);

function toBase64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** True for hosts that must never be fetched: this machine and private / link-local networks. */
function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') && !h.includes(':')) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  if (h.includes(':')) { // IPv6 literal
    return h === '::' || h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:');
  }
  return false;
}

function publicHttpUrl(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_URL_LENGTH) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || isPrivateHost(url.hostname)) return null;
  return url;
}

async function fetchImage(rawUrl) {
  const url = publicHttpUrl(rawUrl);
  if (!url) return { ok: false };
  const allowed = await chrome.permissions.contains({ origins: [url.origin + '/*'] });
  if (!allowed) return { ok: false, needPermission: true };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url.href, { credentials: 'omit', cache: 'force-cache', referrerPolicy: 'no-referrer', signal: ctrl.signal });
    if (!res.ok || !publicHttpUrl(res.url || url.href)) return { ok: false }; // also re-check after redirects
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(png|jpeg|webp|gif|avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(type)) return { ok: false };
    if (Number(res.headers.get('content-length')) > MAX_IMAGE_BYTES) return { ok: false, tooBig: true };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_IMAGE_BYTES) return { ok: false, tooBig: true };
    return { ok: true, type, data: toBase64(buf) };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

let permissionWindowId = null;
async function askImagePermission() {
  if (permissionWindowId !== null) {
    try { await chrome.windows.update(permissionWindowId, { focused: true }); return; } catch { permissionWindowId = null; }
  }
  const w = await chrome.windows.create({ url: chrome.runtime.getURL('permission.html'), type: 'popup', width: 380, height: 330, focused: true });
  permissionWindowId = w && typeof w.id === 'number' ? w.id : null;
}
chrome.windows.onRemoved.addListener((id) => { if (id === permissionWindowId) permissionWindowId = null; });

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Only this extension's own content script, running in a normal web tab.
  if (!sender || sender.id !== chrome.runtime.id || !sender.tab || typeof sender.tab.id !== 'number') return;
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

  if (msg.type === 'bluffy:state') {
    const tabId = sender.tab.id;
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#0D99FF' }).catch(() => {});
    chrome.action.setBadgeText({ tabId, text: msg.active === true ? 'ON' : '' }).catch(() => {});
    return;
  }
  if (msg.type === 'bluffy:fetch-image' && typeof msg.url === 'string') {
    fetchImage(msg.url).then(reply, () => reply({ ok: false }));
    return true; // async reply
  }
  if (msg.type === 'bluffy:ask-image-permission') {
    askImagePermission().catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading') chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
});
