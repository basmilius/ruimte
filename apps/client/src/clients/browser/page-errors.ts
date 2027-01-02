import { PageErrorLog, type PageErrors } from '@ruimte/contracts';
import { create } from 'zustand';

/* What Electron's `<webview>` says of a line on the console of its page. */
export interface GuestConsoleMessage {
    /* 0 to 3: verbose, info, warning and error. */
    level: number;
    message: string;
    line: number;
    sourceId: string;
}

/* A page may log in a loop, so what it says in a moment is one change of the store. */
const PAUSE_MS = 250;

/* Lines on the console of a page that the page did not write: its failed requests, and Electron's advice to a developer of the shell. */
const NOT_OF_THE_PAGE = /^(?:Failed to load resource:|(?:%c)?Electron Security Warning)/;

/* The errors and warnings of the pages this window draws itself, keyed as `useBrowser` is. Apart from the page's row, which would tell the machine of every one. */
export const usePageErrors = create<{ byKey: Record<string, PageErrors> }>(() => ({ byKey: {} }));

const logs = new Map<string, PageErrorLog>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function publish(key: string): void {
    clearTimeout(timers.get(key));
    timers.delete(key);
    const log = logs.get(key);

    if (log !== undefined) {
        usePageErrors.setState((state) => ({ byKey: { ...state.byKey, [key]: log.read() } }));
    }
}

/* The page went to another document. */
export function clearPageErrors(key: string): void {
    const log = logs.get(key) ?? new PageErrorLog(Date.now());
    log.clear(Date.now());
    logs.set(key, log);
    publish(key);
}

export function notePageMessage(key: string, { level, message, line, sourceId }: GuestConsoleMessage): void {
    if (level < 2 || NOT_OF_THE_PAGE.test(message)) {
        return;
    }

    const now = Date.now();
    const log = logs.get(key) ?? new PageErrorLog(now);
    logs.set(key, log);
    log.add(level === 2 ? 'warning' : 'error', message, sourceId === '' ? null : `${sourceId}:${line}`, now);

    if (!timers.has(key)) {
        timers.set(
            key,
            setTimeout(() => publish(key), PAUSE_MS)
        );
    }
}

/* What a page said up to now. The store runs a moment behind, and an agent asks right after a reload. */
export function readPageErrors(key: string): PageErrors | undefined {
    return logs.get(key)?.read();
}

export function forgetPageErrors(key: string): void {
    clearTimeout(timers.get(key));
    timers.delete(key);
    logs.delete(key);
    usePageErrors.setState((state) => {
        const next = { ...state.byKey };
        delete next[key];

        return { byKey: next };
    });
}
