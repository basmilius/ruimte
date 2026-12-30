import { loadTrackpad, patternOf, windowNumberOf } from '../trackpad';
import type { DesktopIpc } from './ipc';

export function installTrackpad(ipc: DesktopIpc, options: { modulePath: string; windows: () => Electron.BrowserWindow[] }): void {
    const trackpad = loadTrackpad(options.modulePath);

    ipc.on('trackpad:haptic', (_event, requested: unknown) => {
        const pattern = patternOf(requested);

        if (pattern !== null) {
            trackpad?.perform(pattern);
        }
    });

    trackpad?.watchSmartZoom((windowNumber, x, y) => {
        const window = options.windows().find((candidate) => windowNumberOf(candidate.getMediaSourceId()) === windowNumber);

        if (window === undefined) {
            return;
        }

        const zoom = window.webContents.getZoomFactor();
        window.webContents.send('trackpad:smart-zoom', { x: x / zoom, y: y / zoom });
    });
}
