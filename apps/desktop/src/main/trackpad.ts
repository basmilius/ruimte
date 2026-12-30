import { patternOf, windowNumberOf, type TrackpadModule } from '../trackpad';
import type { DesktopIpc } from './ipc';

export function installTrackpad(ipc: DesktopIpc, options: { trackpad: TrackpadModule | null; windows: () => Electron.BrowserWindow[] }): void {
    const { trackpad } = options;

    ipc.on('trackpad:haptic', (_event, requested: unknown) => {
        const pattern = patternOf(requested);

        if (pattern !== null) {
            trackpad?.perform(pattern);
        }
    });

    const sendTo =
        (channel: 'trackpad:smart-zoom' | 'trackpad:force-click') =>
        (windowNumber: number, x: number, y: number): void => {
            const window = options.windows().find((candidate) => windowNumberOf(candidate.getMediaSourceId()) === windowNumber);

            if (window === undefined) {
                return;
            }

            const zoom = window.webContents.getZoomFactor();
            window.webContents.send(channel, { x: x / zoom, y: y / zoom });
        };

    trackpad?.watchSmartZoom(sendTo('trackpad:smart-zoom'));
    trackpad?.watchForceClick(sendTo('trackpad:force-click'));
}
