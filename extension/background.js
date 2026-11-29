'use strict';

// Bloopy Size service worker.
// Clicking the toolbar bee (or Alt+Shift+I) injects the inspector into the
// current tab and toggles it. No popup, no settings, no network access.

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

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!sender || sender.id !== chrome.runtime.id || !sender.tab || !msg || msg.type !== 'bloopy:state') return;
  const tabId = sender.tab.id;
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#0D99FF' }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: msg.active === true ? 'ON' : '' }).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading') chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
});
