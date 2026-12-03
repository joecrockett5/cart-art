---
paths:
  - "web/**"
  - "e2e/**"
---

# Web rules

- **Heavy work goes in Workers**: CRC32, header reads over many files, rendering (WASM), zip building, image decoding
  for crops at full size. The main thread only drives UI. Never block it for more than ~50 ms.
- **IndexedDB schema is versioned.** The schema and its version live in `web/src/store/`. Any change to stores or
  record shapes bumps the version and adds an `onupgradeneeded` step that migrates old data; never silently drop it.
  Document the schema in `docs/ARCHITECTURE.md`.
- **Accessibility.** Every control has a visible label or `aria-label`. The grid is keyboard-operable: arrows move
  focus, Space toggles selection, Shift+Space/Shift+click selects a range, Enter opens the editor, Ctrl/Cmd+A selects
  all. Focus is visible. Dialogs trap focus and close on Escape. Colour is never the only signal.
- **No tracking, analytics, telemetry, CDNs or web fonts from third parties.** Everything is bundled.
- **Network:** the only allowed requests are same-origin assets and the configured art host (§5.4). Never send ROM
  bytes, file names or anything but CRC-keyed index/label requests. The e2e network guard fails on anything else.
- ROM files are read with `File.slice()` streaming; never hold a whole library in memory.
- Keys are NFC-normalised ROM stems (`stem.normalize('NFC')`), matching slot-mini's `cart_shell::key`.
- TypeScript is `strict`. Keep `npm run lint` and `npm run typecheck` clean.
