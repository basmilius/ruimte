import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { startBrowser, type RunningBrowser } from '../browser-process.ts';
import { CdpConnection } from './cdp.ts';

const FLAGS = [
    '--headless=new',
    '--remote-debugging-pipe',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--disable-breakpad',
    // What a new page would fetch by itself before the agent goes anywhere.
    '--disable-features=PreconnectToSearch,Translate,OptimizationHints,MediaRouter',
    '--mute-audio',
    '--hide-scrollbars',
    // An empty profile has nothing to keep in a keychain, and asking for one puts a dialog on the person's screen.
    '--password-store=basic',
    '--use-mock-keychain',
    // Chrome goes to loopback past any proxy unless this takes that rule away.
    '--proxy-bypass-list=<-loopback>',
    // The proxy looks names up; Chrome itself never does, not even ahead of a load.
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--disable-quic',
    // A page that opens a window is taken there itself (`driver.ts`), so no page runs that nobody watches.
    '--block-new-web-contents'
];

export type ChromeProcess = RunningBrowser<CdpConnection>;

/* WebRTC sends UDP, which a SOCKS proxy does not carry; only the profile turns that off in a headless Chrome. */
async function writeProfile(profile: string): Promise<void> {
    await mkdir(join(profile, 'Default'), { recursive: true, mode: 0o700 });
    await writeFile(
        join(profile, 'Default', 'Preferences'),
        JSON.stringify({ webrtc: { ip_handling_policy: 'disable_non_proxied_udp' }, translate: { enabled: false } })
    );
}

interface StartOptions {
    path: string;
    profile: string;
    proxyPort: number;
    /* The process ended without being asked to, after it had started. */
    crashed(): void;
    signal: AbortSignal;
}

export function startChrome({ path, profile, proxyPort, crashed, signal }: StartOptions): Promise<ChromeProcess> {
    return startBrowser({
        name: 'Chrome',
        path,
        args: [...FLAGS, `--proxy-server=socks5://127.0.0.1:${proxyPort}`, `--user-data-dir=${profile}`, 'about:blank'],
        stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
        profile,
        prepare: () => writeProfile(profile),
        connect: async (child) => {
            const connection = new CdpConnection(child.stdio[3] as Writable, child.stdio[4] as Readable);
            await connection.send('Browser.getVersion');
            return connection;
        },
        crashed,
        signal
    });
}
