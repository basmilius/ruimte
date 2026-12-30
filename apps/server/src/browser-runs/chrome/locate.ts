import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';

/* Chrome first, then the browsers built on it, which speak the same protocol and draw a page the same way. */
const MAC_APPS = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'];

const LINUX_PROGRAMS = ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'brave-browser', 'chromium', 'chromium-browser'];

const WINDOWS_PROGRAMS = [
    ['Google', 'Chrome', 'Application', 'chrome.exe'],
    ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
    ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe']
];

export function chromeCandidates(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): string[] {
    const { join } = platform === 'win32' ? win32 : posix;
    if (platform === 'darwin') {
        const folders = ['/Applications', ...(env.HOME ? [join(env.HOME, 'Applications')] : [])];
        return MAC_APPS.flatMap((app) => folders.map((folder) => join(folder, `${app}.app`, 'Contents', 'MacOS', app)));
    }
    if (platform === 'win32') {
        const folders = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((folder) => folder !== undefined);
        return WINDOWS_PROGRAMS.flatMap((parts) => folders.map((folder) => join(folder, ...parts)));
    }
    const folders = (env.PATH ?? '').split(':').filter((folder) => folder !== '');
    return LINUX_PROGRAMS.flatMap((program) => folders.map((folder) => join(folder, program)));
}

/* The Chrome of this machine, looked for at every launch so one installed since counts; null without one. */
export function findChrome(): string | null {
    return chromeCandidates(process.platform, process.env).find((path) => existsSync(path)) ?? null;
}
