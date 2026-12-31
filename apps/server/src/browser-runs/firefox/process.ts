import type { ChildProcess } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reservedPorts } from '../../ports/reserved-ports.ts';
import { startBrowser, type RunningBrowser } from '../browser-process.ts';
import { BidiConnection } from './bidi.ts';

/*
 * Read once, from the throwaway profile. The proxies themselves come over the protocol, one for Firefox and one for
 * the pages; these only keep every connection inside them.
 */
const PREFS: Readonly<Record<string, string | number | boolean>> = {
    // Firefox goes to loopback past any proxy unless these take that rule away.
    'network.proxy.allow_hijacking_localhost': true,
    'network.proxy.no_proxies_on': '',
    'network.proxy.failover_direct': false,
    'network.http.http3.enable': false,
    'network.dns.disablePrefetch': true,
    'network.trr.mode': 5,
    // WebRTC sends UDP, which a SOCKS proxy does not carry.
    'media.peerconnection.ice.proxy_only': true,
    // A page that opens a window goes there itself, so no page runs that nobody watches.
    'browser.link.open_newwindow': 1,
    'browser.link.open_newwindow.restriction': 0,
    // A middle click on no link starts scrolling with the pointer, and the wheel does nothing until that ends.
    'general.autoScroll': false,
    // What Firefox would fetch, ask or show by itself.
    'app.normandy.enabled': false,
    'app.update.disabledForTesting': true,
    'browser.aboutwelcome.enabled': false,
    'browser.newtabpage.enabled': false,
    'browser.region.network.url': '',
    'browser.safebrowsing.downloads.enabled': false,
    'browser.safebrowsing.malware.enabled': false,
    'browser.safebrowsing.phishing.enabled': false,
    'browser.shell.checkDefaultBrowser': false,
    'browser.startup.page': 0,
    'browser.translations.enable': false,
    'datareporting.healthreport.uploadEnabled': false,
    'datareporting.policy.dataSubmissionEnabled': false,
    'extensions.getAddons.cache.enabled': false,
    'extensions.update.enabled': false,
    'media.volume_scale': '0.0',
    'network.captive-portal-service.enabled': false,
    'network.connectivity-service.enabled': false,
    'signon.rememberSignons': false,
    'toolkit.telemetry.enabled': false,
    'toolkit.telemetry.server': '',
    'toolkit.telemetry.unified': false
};

const ADDRESS = /WebDriver BiDi listening on (ws:\/\/127\.0\.0\.1:(\d+))/;

export type FirefoxProcess = RunningBrowser<FirefoxConnection>;

/* The protocol, whose port on loopback no page reaches for as long as it is open. */
export class FirefoxConnection {
    readonly bidi: BidiConnection;
    private readonly unreserve: () => void;

    constructor(bidi: BidiConnection, unreserve: () => void) {
        this.bidi = bidi;
        this.unreserve = unreserve;
    }

    close(): void {
        this.bidi.close();
        this.unreserve();
    }
}

async function writeProfile(profile: string): Promise<void> {
    await mkdir(profile, { recursive: true, mode: 0o700 });
    await writeFile(
        join(profile, 'user.js'),
        Object.entries(PREFS)
            .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`)
            .join('')
    );
}

/* The address Firefox prints once it listens. What it prints after that is read and dropped, or it would stop on a full pipe. */
function listening(child: ChildProcess): Promise<{ url: string; port: number }> {
    return new Promise((resolve) => {
        let said: string | null = '';
        child.stderr?.setEncoding('utf8').on('data', (text: string) => {
            if (said === null) {
                return;
            }
            said += text;
            const [, url, port] = ADDRESS.exec(said) ?? [];
            if (url !== undefined && /\n/.test(said.slice(said.indexOf(url)))) {
                said = null;
                resolve({ url, port: Number(port) });
            }
        });
    });
}

interface StartOptions {
    path: string;
    profile: string;
    proxyPort: number;
    /* The process ended without being asked to, after it had started. */
    crashed(): void;
    signal: AbortSignal;
}

/* What a user context or the browser itself connects through. */
export function socksProxy(port: number): Record<string, unknown> {
    return { proxyType: 'manual', socksProxy: `127.0.0.1:${port}`, socksVersion: 5 };
}

export function startFirefox({ path, profile, proxyPort, crashed, signal }: StartOptions): Promise<FirefoxProcess> {
    return startBrowser({
        name: 'Firefox',
        path,
        args: [
            '--headless',
            '--no-remote',
            // Without it the process that starts on Windows leaves at once and the browser is another one.
            ...(process.platform === 'win32' ? ['--wait-for-browser'] : []),
            '--profile',
            profile,
            '--remote-debugging-port=0',
            'about:blank'
        ],
        env: { MOZ_CRASHREPORTER_DISABLE: '1' },
        stdio: ['ignore', 'ignore', 'pipe'],
        profile,
        prepare: () => writeProfile(profile),
        connect: async (child) => {
            const { url, port } = await listening(child);
            const unreserve = reservedPorts.reserve(port);
            try {
                const bidi = await BidiConnection.open(`${url}/session`);
                await bidi.send('session.new', {
                    capabilities: {
                        alwaysMatch: {
                            // An alert and leaving the page go on; a question gets the answer that changes nothing.
                            unhandledPromptBehavior: { alert: 'accept', beforeUnload: 'accept', default: 'dismiss' },
                            proxy: socksProxy(proxyPort)
                        }
                    }
                });
                await bidi.send('session.subscribe', { events: ['browsingContext', 'log.entryAdded'] });
                return new FirefoxConnection(bidi, unreserve);
            } catch (e) {
                unreserve();
                throw e;
            }
        },
        crashed,
        signal
    });
}
