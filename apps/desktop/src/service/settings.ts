import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isNotFound } from '@adecore/utils/errors';
import { writeAtomicSync } from '@adecore/utils/fs';
import type { ServiceSupport } from '@ruimte/desktop-bridge';

interface SupportFacts {
    packaged: boolean;
    platform: NodeJS.Platform;
    /* `APPIMAGE`, which the AppImage runtime sets to the image's own path. */
    appImage: string | undefined;
}

export function serviceSupport(facts: SupportFacts): ServiceSupport {
    if (!facts.packaged) {
        return 'dev';
    }
    if (facts.platform === 'linux' && facts.appImage) {
        return 'appimage';
    }
    return 'supported';
}

export interface KeepRunningSetting {
    read(): boolean;
    write(keepRunning: boolean): void;
}

/*
 * "Keep this machine running when Ruimte quits", kept by the shell in `userData` rather than by the
 * client, because the shell needs it before any window exists. Unset means on, since a machine that
 * stops with the app is out of reach from anywhere else; where there is no service it is always off.
 */
export function keepRunningSetting(path: string, support: ServiceSupport): KeepRunningSetting {
    let logged = false;

    return {
        read() {
            if (support !== 'supported') {
                return false;
            }
            try {
                const stored = JSON.parse(readFileSync(path, 'utf8')) as { keepRunning?: unknown };
                return typeof stored.keepRunning === 'boolean' ? stored.keepRunning : true;
            } catch (e) {
                // Every ask for the state reads, so a file that stays unreadable is logged once.
                if (!isNotFound(e) && !logged) {
                    logged = true;
                    console.error('The background service setting could not be read, so it counts as on:', e);
                }

                return true;
            }
        },
        write(keepRunning) {
            mkdirSync(dirname(path), { recursive: true });
            writeAtomicSync(path, `${JSON.stringify({ keepRunning }, null, 2)}\n`);
        }
    };
}
