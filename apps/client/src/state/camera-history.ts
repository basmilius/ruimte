import { emptyCameraHistory, type CameraHistory } from '@/canvas-model/camera-history';
import { createListeners } from '@/listeners';

/*
 * Per view and in memory only: a canvas store is dropped when its view leaves the grid, and the way
 * back must outlive that. It never reaches the project files and does not survive a reload.
 */
const histories = new Map<string, CameraHistory>();
const listeners = createListeners();

export const subscribeCameraHistories = listeners.subscribe;

export function historyOf(viewId: string): CameraHistory {
    return histories.get(viewId) ?? emptyCameraHistory();
}

export function setHistory(viewId: string, history: CameraHistory): void {
    histories.set(viewId, history);
    listeners.notify();
}

/* A project that unloads takes its views with it. */
export function forgetCameraHistories(): void {
    histories.clear();
    listeners.notify();
}
