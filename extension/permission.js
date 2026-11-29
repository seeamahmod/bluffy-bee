'use strict';

const status = document.getElementById('status');

document.getElementById('yes').addEventListener('click', async () => {
  let granted = false;
  try { granted = await chrome.permissions.request({ origins: ['<all_urls>'] }); } catch { granted = false; }
  status.hidden = false;
  status.textContent = granted ? 'Allowed. Go back and click the image again to copy it.' : 'Not allowed. Copy image will keep using “Open original” on sites that block it.';
  if (granted) setTimeout(() => window.close(), 1600);
});

document.getElementById('no').addEventListener('click', () => window.close());
