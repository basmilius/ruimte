import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';

/* Where a browser is looked for, the one that goes first on top. */
interface Programs {
    /* The app and the program in it. */
    mac: ReadonlyArray<readonly [app: string, program: string]>;
    linux: readonly string[];
    windows: ReadonlyArray<readonly string[]>;
}

/* Chrome first, then the browsers built on it, which speak the same protocol and draw a page the same way. */
export const CHROME: Programs = {
    mac: ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].map((app) => [app, app] as const),
    linux: ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'brave-browser', 'chromium', 'chromium-browser'],
    windows: [
        ['Google', 'Chrome', 'Application', 'chrome.exe'],
        ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
        ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe']
    ]
};

export const FIREFOX: Programs = {
    mac: ['Firefox', 'Firefox Developer Edition', 'Firefox Nightly'].map((app) => [app, 'firefox'] as const),
    linux: ['firefox', 'firefox-esr'],
    windows: [
        ['Mozilla Firefox', 'firefox.exe'],
        ['Firefox Developer Edition', 'firefox.exe'],
        ['Firefox Nightly', 'firefox.exe']
    ]
};

export function programCandidates(programs: Programs, platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): string[] {
    const { join } = platform === 'win32' ? win32 : posix;
    if (platform === 'darwin') {
        const folders = ['/Applications', ...(env.HOME ? [join(env.HOME, 'Applications')] : [])];
        return programs.mac.flatMap(([app, program]) => folders.map((folder) => join(folder, `${app}.app`, 'Contents', 'MacOS', program)));
    }
    if (platform === 'win32') {
        const folders = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((folder) => folder !== undefined);
        return programs.windows.flatMap((parts) => folders.map((folder) => join(folder, ...parts)));
    }
    const folders = (env.PATH ?? '').split(':').filter((folder) => folder !== '');
    return programs.linux.flatMap((program) => folders.map((folder) => join(folder, program)));
}

function find(programs: Programs): string | null {
    return programCandidates(programs, process.platform, process.env).find((path) => existsSync(path)) ?? null;
}

/* The browser of this machine, looked for at every launch so one installed since counts; null without one. */
export function findChrome(): string | null {
    return find(CHROME);
}

export function findFirefox(): string | null {
    return find(FIREFOX);
}
