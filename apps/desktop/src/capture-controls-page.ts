import type { CaptureControlsState } from '@ruimte/desktop-bridge';

/*
 * The page of the floating controls of a running recording (`main/capture-controls.ts`): a timer, what
 * is recorded and a stop button. Its preload draws it, so the page holds no script and its policy
 * allows none. The preload bundles this file, so it imports nothing at runtime.
 */

/* Between the controls' preload and the shell, on that window's own `webContents.ipc`, never the app's channels. */
export const CONTROLS_STATE_CHANNEL = 'capture-controls:state';
export const CONTROLS_STOP_CHANNEL = 'capture-controls:press-stop';

export const CONTROLS_WIDTH = 248;
export const CONTROLS_HEIGHT = 44;

/*
 * The tokens of `@adecore/ui/theme.css` this page draws with, since a `data:` document loads no
 * stylesheet; a test holds them equal. The shell sets the app's theme as `prefers-color-scheme`.
 */
export const CONTROLS_COLORS = {
    light: {
        'surface-raised': '#ffffff',
        'surface-hover': '#f3f3f5',
        'surface-active': '#dcdce2',
        border: 'rgb(0 0 0 / 0.11)',
        text: '#18181b',
        'text-muted': '#6f6f78',
        'status-error': '#b91c1c'
    },
    dark: {
        'surface-raised': '#18181c',
        'surface-hover': '#202024',
        'surface-active': '#28282e',
        border: 'rgb(255 255 255 / 0.07)',
        text: '#ececf1',
        'text-muted': '#9a9aa6',
        'status-error': '#f87171'
    }
} as const;

function colorVariables(colors: Readonly<Record<string, string>>): string {
    return Object.entries(colors)
        .map(([name, value]) => `--${name}: ${value};`)
        .join(' ');
}

/* As long as the controls show; the client names the view or node, which is never longer than this is wide. */
const LABEL_MAX = 200;

export function parseControlsState(value: unknown): CaptureControlsState | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const state = value as { startedAt?: unknown; label?: unknown };

    if (typeof state.startedAt !== 'number' || !Number.isFinite(state.startedAt) || state.startedAt < 0 || typeof state.label !== 'string') {
        return null;
    }

    return { startedAt: state.startedAt, label: state.label.slice(0, LABEL_MAX) };
}

/* `0:07`, `12:34`, `1:02:03`; a clock that runs behind the start reads zero. */
export function formatElapsed(ms: number): string {
    const total = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = String(total % 60).padStart(2, '0');

    return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

export interface ControlsWords {
    lang: string;
    title: string;
    stop: string;
    stopLabel: string;
}

const WORDS: Readonly<Record<'en' | 'nl', ControlsWords>> = {
    en: { lang: 'en', title: 'Recording', stop: 'Stop', stopLabel: 'Stop recording' },
    nl: { lang: 'nl', title: 'Opname', stop: 'Stop', stopLabel: 'Opname stoppen' }
};

export function controlsWords(language: string | undefined): ControlsWords {
    return language?.toLowerCase().startsWith('nl') ? WORDS.nl : WORDS.en;
}

function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/* The page as a `data:` document. The words are the shell's own; what is recorded comes in later as text. */
export function controlsPageHtml(words: ControlsWords): string {
    return `<!doctype html>
<html lang="${words.lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(words.title)}</title>
<style>
:root { color-scheme: light dark; ${colorVariables(CONTROLS_COLORS.light)} }
@media (prefers-color-scheme: dark) { :root { ${colorVariables(CONTROLS_COLORS.dark)} } }
html, body { margin: 0; height: 100%; overflow: hidden; background: var(--surface-raised); color: var(--text); font: 14px/20px system-ui, -apple-system, sans-serif; user-select: none; cursor: default; }
body { display: flex; align-items: center; gap: 8px; padding: 0 6px 0 12px; box-sizing: border-box; -webkit-app-region: drag; border: 1px solid var(--border); border-radius: 10px; }
#dot { width: 8px; height: 8px; border-radius: 50%; background: var(--status-error); flex: none; }
#time { font-variant-numeric: tabular-nums; flex: none; }
#label { flex: 1; min-width: 0; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#stop { -webkit-app-region: no-drag; flex: none; height: 30px; padding: 0 12px; border: 0; border-radius: 7px; background: var(--surface-hover); color: var(--text); font: inherit; font-weight: 600; cursor: pointer; }
#stop:hover { background: var(--surface-active); }
#stop:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
</style>
</head>
<body>
<span id="dot" aria-hidden="true"></span>
<span id="time" role="timer">0:00</span>
<span id="label"></span>
<button id="stop" type="button" aria-label="${escapeHtml(words.stopLabel)}">${escapeHtml(words.stop)}</button>
</body>
</html>`;
}
