# Capture

A screenshot or a recording a person takes of Ruimte itself: the whole window, one view or one node, picked like sharing a screen in a video call. The seams are in `types.ts`.

- The recorder knows no source. A source is opened only after the recorder reserved the session (`SourceOpener`), so a page hidden by the render distance is made live first; a hidden guest gives no frames and a start on it never ends.
- A stream comes only from `getDisplayMedia()`, which the shell answers once with the target it armed (`armCapture`). A tab source id for `getUserMedia` is no route: Chromium asks the camera permission for it, and that stays closed.
- A browser node's page is captured as the guest itself, sharp at any canvas zoom, and goes on while the canvas pans it out of its cell. A view, and any other node, is the window cut with Region Capture (`cropTo`), so what lies over a node shows and the picker says so. Element Capture (`restrictTo`) gives no frames of an element under a transformed ancestor, and every node on a canvas stands under the camera's transform, even at zoom 1 (measured December 17, 2026); it is only tried where no ancestor is transformed.
- The first frames after a cut may still be the whole window. The worker holds back frames of another shape than the clip until one fits or `MISFIT_GRACE_MS` passed, so no clip opens on a flash of the window.
- A source that ends by itself says why (`onEnded`: `gone` or `hidden`), and the recorder finishes, saves and says it (`source-gone`, `source-hidden`). A recording or an unsaved one holds the window's closing, and the window says so, since Electron drops a held close without a word. A quit, a relaunch and an update ask in the shell first (`apps/desktop/src/capture-holds.ts`), before the machine stops or any window closes.
- A source is asked at twice the cadence and the recorder encodes on its own clock in a worker, with WebCodecs and Mediabunny into an MP4 with its index in front. `MediaRecorder` writes no duration into the file, so it is not used.
- The size is fixed at the start with `captureFrameSize` (`capture-size.ts`): the source as laid out, before any canvas zoom, times the device pixel ratio, scaled down above 3840 by 2160 and padded to even sides. Canvas zoom never changes the size of a video.
- The recorder draws a pointer only when the frames do not already show Chromium's own (`pointerInFrames`), never a second one. There is no setting to leave the pointer out: Chromium draws its own into every frame of a page and ignores `cursor: 'never'`.
- The controls of a running recording live in a window of the shell of their own, so a recording of this window never shows them. They run with the window and not with its workspace, since a recording goes on while a person closes the project.
- The folder is the shell's own (`apps/desktop/src/capture-folder.ts`), taken only from its folder dialog, so a page names a file and never a place. Both sides hold that name against `packages/desktop-bridge/src/capture-name.ts`, so a title never makes a name the shell refuses.
- A recording goes on while the window is on another Space or hidden, since Chromium keeps drawing what is captured. The controls are a panel that never activates the app or changes its process type, or macOS would take the person to another Space.
- Only a person starts a capture. No agent tool records, and there is no microphone; the microphone belongs to dictation and Voice.

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- Capture is Ruimte-wide, not a feature of one node: one button at the foot of the rail, under Voice, a picker for the window, a view or a node (Bas and Jorden, December 17, 2026).
- A finished recording goes to Downloads, or the folder a person chose in Settings, and, unless a person turned it off, onto the clipboard as a file, so it pastes into a chat at once.
