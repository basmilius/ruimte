# Browser pages

Where a page lives and how an agent drives it: `apps/server/src/browser/CLAUDE.md`.

- Electron destroys a `<webview>` guest when the element or an ancestor changes parent, so every page is parked in one layer over the canvas (`WebviewParking.tsx`), cells draw over it through `apps/client/src/surface/CellOverlay.tsx`, and a page cuts holes for the nodes on top of it (`page-clip.ts`).
- Render distance only hides a page (`visibility: hidden`) while its node shows the last picture (`page-distance.ts`, `BrowserPlate.tsx`). Never `suspend`, `destroy`, `remove`, reparent, `ensure()` or set a new `src` for distance. Only the layer writes `far`.
- Chromium never captures a hidden guest, so a far page is redrawn transparently for its picture (`revealing`); anything else hidden fails rather than hangs.
- A recorded page stays live: a recording holds it (`pageSnapshots.holdPage`, or `holdView` for every page in sight of a recorded view or window) and `pageFar` reads that as `recording`. A start waits a bounded time for the page to be drawn (`pageSnapshots.live`) and lets go when it is not, so the distance rule is back. The layer tells each page's size before the camera's scale (`placed`, `sizeOf`), which is what a recording of a page is sized from, and a page the layer stops drawing ends its recording (`apps/client/src/capture/sources`).

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- **Allow agent control** is off by default. The verified window holding the page offers the switch and explains project-wide access, the current sign-in, shared website storage and permission across navigation and restart. Another verified window on the same account can revoke permission.
- The browser menu shows whether control is off, available, in use, saved without a verified page, or still stopping. **Browser agent control** lists saved permissions for the project, including closed pages. **Stop all and clear permissions** revokes them together. An unconfirmed stop remains visible.
- Inspect takes precedence over agent control. An old daemon is labeled as using the old access rules and needs an update. A missing verified desktop bridge leaves control unavailable.

- A page on a canvas has a render distance (Settings, Views, Canvas). Past it the page keeps running out of sight and its node shows its last picture. The page with the keyboard stays live, and so does a page being recorded, from its start to its end. **Unlimited** draws every page live at every zoom.
- An HTML file's preview on a canvas has the same render distance, and past it its node shows the last picture of the preview too. Unlike a page, the preview stops running there. Its pictures stay in memory per machine and path, a limited number of them (`files/html-snapshots.ts`), and a file that was never live in sight shows its mark and name.
- A page in a `<webview>` does not pinch-zoom, since Chromium scales only the top-most widget. A `WebContentsView` per page and `setZoomFactor` were weighed and rejected.
