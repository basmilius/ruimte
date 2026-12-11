import { isPathBelow } from '@ruimte/contracts';
import { dirnameOf } from '@/paths/file-path';

/* Changes this close together reload a preview once, so an agent that writes a page and its stylesheet costs one reload. */
export const PREVIEW_RELOAD_MS = 300;

const PAGE_FILE = /\.html?$/i;

/*
 * Whether a change can alter what the page at `page` shows: the page itself, or anything under its
 * folder except another page beside it. A page that frames its neighbor misses that neighbor's change,
 * which is rare, and Retry covers it; fifty screens in one folder no longer reload for each other.
 */
export function changeTouchesPage(page: string, changed: string): boolean {
    if (changed === page) {
        return true;
    }

    const folder = dirnameOf(page);

    if (changed !== folder && !isPathBelow(folder, changed)) {
        return false;
    }

    return dirnameOf(changed) !== folder || !PAGE_FILE.test(changed);
}

export interface Coalesced {
    request(): void;
    cancel(): void;
}

/* Runs `run` once `ms` after the first request, however many more come in before then. */
export function coalesced(run: () => void, ms: number): Coalesced {
    let timer: ReturnType<typeof setTimeout> | null = null;

    return {
        request: () => {
            if (timer !== null) {
                return;
            }

            timer = setTimeout(() => {
                timer = null;
                run();
            }, ms);
        },
        cancel: () => {
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
        }
    };
}
