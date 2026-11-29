'use strict';

// Bloopy Size service worker.
// - Clicking the toolbar bee (or Alt+Shift+I) injects the inspector into the
//   current tab and toggles it.
// - Copy image: when a site blocks other pages from reading its images, the
//   inspector asks this worker to fetch that one image. That only works after
//   the user grants the OPTIONAL "read images on all sites" permission in
//   permission.html. Nothing is ever sent anywhere; bytes go straight back to
//   the tab that asked.

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

async function toggleIn(tab) {
  if (!tab || typeof tab.id !== 'number') return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'bloopy:toggle' });
  } catch {
    // Browser-protected page (chrome://, Web Store, PDF viewer…). Flash a hint.
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#F24822' });
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    await chrome.action.setTitle({ tabId: tab.id, title: 'Bloopy Size can’t run on this page' });
    setTimeout(() => chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {}), 1500);
  }
}

chrome.action.onClicked.addListener(toggleIn);

function toBase64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function fetchImage(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return { ok: false }; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false };
  const allowed = await chrome.permissions.contains({ origins: [url.origin + '/*'] });
  if (!allowed) return { ok: false, needPermission: true };
  for (const credentials of ['omit', 'include']) {
    try {
      const res = await fetch(url.href, { credentials, cache: 'force-cache' });
      if (!res.ok) continue;
      const type = (res.headers.get('content-type') || '').split(';')[0].trim();
      if (!type.startsWith('image/') || type === 'image/svg+xml') return { ok: false };
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_IMAGE_BYTES) return { ok: false, tooBig: true };
      return { ok: true, type, data: toBase64(buf) };
    } catch { /* try next */ }
  }
  return { ok: false };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!sender || sender.id !== chrome.runtime.id || !msg) return;

  if (msg.type === 'bloopy:state' && sender.tab) {
    const tabId = sender.tab.id;
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#0D99FF' }).catch(() => {});
    chrome.action.setBadgeText({ tabId, text: msg.active === true ? 'ON' : '' }).catch(() => {});
    return;
  }
  if (msg.type === 'bloopy:fetch-image' && sender.tab && typeof msg.url === 'string') {
    fetchImage(msg.url).then(reply, () => reply({ ok: false }));
    return true; // async reply
  }
  if (msg.type === 'bloopy:ask-image-permission' && sender.tab) {
    chrome.windows.create({ url: chrome.runtime.getURL('permission.html'), type: 'popup', width: 380, height: 330, focused: true }).catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading') chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
});
