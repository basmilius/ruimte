import { electron } from '../electron';
import type { DesktopIpc } from './ipc';

const { powerMonitor } = electron;

export function installPower(ipc: DesktopIpc): void {
    ipc.handle('power:idle-state', (_event, thresholdSeconds: unknown) => {
        const threshold = typeof thresholdSeconds === 'number' && Number.isInteger(thresholdSeconds) && thresholdSeconds > 0 ? thresholdSeconds : 120;
        return powerMonitor.getSystemIdleState(threshold);
    });
}
