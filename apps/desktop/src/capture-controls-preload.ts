import { CONTROLS_STATE_CHANNEL, CONTROLS_STOP_CHANNEL, formatElapsed, parseControlsState } from './capture-controls-page';

// A plain require: the bundler's ESM interop copies enumerable keys, and electron's are getters.
const { ipcRenderer } = require('electron') as typeof import('electron');

/*
 * Draws the floating controls of a running recording into their page, which holds no script of its
 * own, and says when stop is pressed. Nothing is exposed to the page: it has no bridge at all.
 */
let startedAt: number | null = null;

function tick(): void {
    const time = document.getElementById('time');

    if (time !== null && startedAt !== null) {
        time.textContent = formatElapsed(Date.now() - startedAt);
    }
}

ipcRenderer.on(CONTROLS_STATE_CHANNEL, (_event, value: unknown) => {
    const state = parseControlsState(value);

    if (state === null) {
        return;
    }

    startedAt = state.startedAt;
    const label = document.getElementById('label');

    if (label !== null) {
        label.textContent = state.label;
        label.title = state.label;
    }

    tick();
});

window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('stop')?.addEventListener('click', () => ipcRenderer.send(CONTROLS_STOP_CHANNEL));
    setInterval(tick, 250);
});
