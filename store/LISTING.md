# Chrome Web Store submission — Bluffy Bee 1.4.0

Upload `dist/bluffy-bee-1.4.0.zip` in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole), then fill the tabs with the text below.

## Store listing tab

**Name** (from manifest): Bluffy Bee

**Summary** (from manifest, 122/132 chars):
Hover anything on a website to read its size, spacing, fills, radius, typography and effects, laid out like a design tool.

**Category:** Developer Tools  ·  **Language:** English

**Description:**

```
Bluffy Bee is a hover inspector for designers. Click the bee (or press Alt+Shift+I), point at anything on a website, and read it the way a design tool shows it — no DevTools, no code.

WHAT YOU SEE
• Size — width × height in px
• Spacing — padding, margins ("Margin around 16px" when equal), gutters between items and the distance to the parent, drawn right on the page
• Fill — colours, gradients and images, with opacity
• Corner radius — per corner when they differ, plus iOS-style corner smoothing
• Stroke — weight per side when it differs
• Typography — font, weight (Bold · 700), size, line height, letter and paragraph spacing, alignment, vertical trim and truncation
• Effects — drop shadow, inner shadow, layer blur and background blur
• Hover state — when the site changes something on hover, you see default → hover side by side

Only values that actually exist are shown. No 0px radius, no empty effects.

COPY ANYTHING
Click to pin the panel, then click any value or colour to copy it. Press C to copy the whole element as CSS. Images copy straight to your clipboard at their original size, ready to paste into your design file.

PRIVATE AND LIGHT
• Runs only on the tab where you click the bee
• No data collected, no accounts, no analytics, no network requests
• No settings, no popup, no dependencies
• Open source: https://github.com/seeamahmod/bluffy-bee

Keys: Alt+Shift+I start/stop · Click pin · C copy as CSS · Esc unpin/exit
```

**Graphic assets** (all in `store/`):

| Field | File | Size |
|---|---|---|
| Store icon | `icon-128.png` | 128 × 128 |
| Screenshots (upload in this order) | `screenshot-1-element.png` … `screenshot-5-copy.png` | 1280 × 800 |
| Small promo tile | `promo-small-440x280.png` | 440 × 280 |
| Marquee promo tile | `promo-marquee-1400x560.png` | 1400 × 560 |
| Promo video | `bluffy-bee-promo.mp4` → upload to YouTube, paste the link | 1280 × 720, 30 s |

The store only takes a **YouTube link** for the video. Upload `bluffy-bee-promo.mp4` to YouTube (Public or Unlisted), then paste its URL in **Global promo video**. Suggested YouTube title: *Bluffy Bee — inspect any website like a design file*. The video has no sound.

**Official URL:** none  ·  **Homepage URL:** https://github.com/seeamahmod/bluffy-bee  ·  **Support URL:** https://github.com/seeamahmod/bluffy-bee/issues

## Privacy practices tab

**Single purpose:**
Inspect the layout and styles of elements on the current web page (size, spacing, colours, typography, effects) and copy those values.

**Permission justifications:**

- **activeTab** — Bluffy Bee only runs on the tab where the user clicks the toolbar icon or presses the shortcut. activeTab gives temporary access to that tab so the inspector can read element sizes and styles.
- **scripting** — Used to inject the inspector script into the active tab when the user clicks the icon. No script is injected anywhere else, and no remote code is used.
- **Host permission (optional, `<all_urls>`)** — Not requested at install. It is requested only if the user chooses to copy an image from a site that blocks other pages from reading its images. With it, the extension fetches only the single image the user clicked (no cookies, no private/local networks) and places it on the user's clipboard. It is never used to read or change page content.

**Remote code:** No, I am not using remote code.

**Data usage:** tick **none** of the data types. Then certify all three:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/seeamahmod/bluffy-bee/blob/main/PRIVACY.md

## Distribution tab

Free · Public · All regions.
