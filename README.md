# Bloopy Size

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

## Copying values

**Click** to pin the tooltip, then click any value or colour to copy it (colours copy as `#RRGGBB`, or `#RRGGBBAA` when transparent). Press **C** to copy all of it as CSS. **Esc** unpins, then exits.

## Install (developer mode)

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Click **Load unpacked** and pick the **`extension`** folder (the one that contains `manifest.json`).
3. Pin the bee to the toolbar.

## Security & weight

- Manifest V3 with only `activeTab` + `scripting`. **No host permissions** — it can only touch a tab after you click the bee or press the shortcut.
- No network requests, no storage, no analytics, no remote code, no `eval`. Strict extension-page CSP.
- The overlay lives in a **closed** Shadow DOM. Page data is written with `textContent` only — nothing from the page is parsed as HTML.
- Page clicks are blocked only while inspecting, so nothing gets clicked by accident.
- No dependencies, no build step.

## Develop

`dev/demo.html` loads the content script directly (it starts automatically outside the extension). Serve the repo root with any static server and open `/dev/demo.html`.

```powershell
Compress-Archive -Path extension\* -DestinationPath dist\bloopy-size.zip -Force
```

## License

MIT — see [LICENSE](LICENSE).
