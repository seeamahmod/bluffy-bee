<p align="center"><img src="assets/logo.png" width="128" alt="Bluffy Bee logo"></p>

# Bluffy Bee

A Chrome extension for designers: hover anything on any website and read it the way Figma shows it.

Click the bee (or press **Alt+Shift+I**) and it starts. No popup, no settings.

## What you see

Coloured areas on the page each carry their value, and the tooltip shows a key for the colours on screen:

| Colour | Means |
|---|---|
| Blue | Size (W × H) of what you hover |
| Purple | Padding |
| Pink (striped) | Gutter / gap between items or sections |
| Amber | Margin |
| Red lines | Distance to the parent's edges |

The tooltip only lists properties that actually exist — no `0px` radius, no `100%` opacity, no empty effects.

- **Elements** — W/H, padding as Figma's horizontal / vertical fields (or four sides), gutter, margin ("Margin around 16px" when equal), opacity, corner radius + iOS smoothing, fills, strokes, effects.
- **Padding includes centred containers** — a `max-width; margin: 0 auto` child counts as padding, like it would in Figma.
- **Text** — font, weight as name + number (Bold · 700), size, line height, letter / paragraph spacing, alignment, wrap, truncation, colour.
- **Gutters & section gaps** — hover the space between items; distances to the container are drawn on all four sides.
- **Effects** — drop / inner shadow, layer / background blur, plus glass, noise and texture when detectable.
- **Hover state** — when the site changes something on hover (fill, text colour, stroke, shadow, opacity, transform…), the tooltip shows *default → hover* side by side. Also works when a parent's hover changes a child (e.g. a card hover recolouring its title). Nothing is shown when hover changes nothing.
- **Images** — an element's own image (`<img>`, CSS background, video poster, canvas) appears in Fill with a thumbnail, format and real pixel size. Pin an element to list the images inside it too. Only raster images are listed (JPG, PNG, WebP, GIF, AVIF); SVG icons are skipped.

## Copying values

**Click** to pin the tooltip, then click any value or colour to copy it (colours copy as `#RRGGBB`, or `#RRGGBBAA` when transparent). Press **C** to copy all of it as CSS. **Esc** unpins, then exits.

Click an image row (or its blue button) to **copy the image straight to the clipboard** — ready to paste into Figma. It takes the largest version the site offers (from `srcset` / `image-set`) at its original pixel size. PNG originals are copied byte-for-byte; JPG, WebP, AVIF and others are copied as lossless PNG (the only image type the clipboard accepts). The second button **opens the original** file in a new tab.

Some sites (Facebook, many CDNs) don't let other pages read their images. The first time you copy from one, Bluffy Bee shows **Allow image copying**. Click it, approve once, and Copy image then works everywhere — like Chrome's own “Copy image”. This is an *optional* permission: it's never requested up front, the image is only read when you click copy, nothing is sent anywhere, and you can turn it off any time in `chrome://extensions` → Bluffy Bee → Site access.

## Install (developer mode)

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Click **Load unpacked** and pick the **`extension`** folder (the one that contains `manifest.json`).
3. Pin the bee to the toolbar.

## Security & weight

- Manifest V3 with only `activeTab` + `scripting`. **No host permissions** by default — it can only touch a tab after you click the bee or press the shortcut. The one optional permission (reading images on other sites) is only requested when you ask to copy a blocked image.
- No data collection, no storage, no analytics, no remote code, no `eval`. Strict extension-page CSP (`default-src 'self'`).
- No other extension or web page can talk to it (`externally_connectable` is empty); the background worker only accepts strictly shaped messages from its own content script.
- Image copying (optional) fetches only the one image you clicked: **no cookies**, only public `http(s)` hosts (never localhost or private networks, also after redirects), only raster image types, 25 MB cap, 15 s timeout.
- The overlay lives in a **closed** Shadow DOM. Page data is written with `textContent` only — nothing from the page is parsed as HTML. "Open original" only opens `http(s)` links.
- Page clicks are blocked only while inspecting, so nothing gets clicked by accident.
- No dependencies, no build step. See the [privacy policy](https://bluffy-bee-privacy.vercel.app).

## Develop

`dev/demo.html` loads the content script directly (it starts automatically outside the extension). Serve the repo root with any static server and open `/dev/demo.html`.

```powershell
Compress-Archive -Path extension\* -DestinationPath dist\bluffy-bee.zip -Force
```

Chrome Web Store images live in `store/` and the listing text in [store/LISTING.md](store/LISTING.md). To re-render the images after a UI change, run `node store/src/serve.js` in one terminal and `node store/src/render.js` in another. `node store/src/record.js` re-records the 30-second promo video (`store/bluffy-bee-promo.mp4`) the same way, using only Chrome.

## License

MIT — see [LICENSE](LICENSE).
