import { writeShot } from '../shots.ts';
import { isLocalAddress } from '../visuals/local-address.ts';
import { SYSTEM_SOCKS_DEPS } from '../visuals/socks-proxy.ts';
import { clearLeftovers } from './browser-process.ts';
import { ChromeEngine } from './chrome/driver.ts';
import { FirefoxEngine } from './firefox/driver.ts';
import { findChrome, findFirefox } from './locate.ts';
import type { BrowserRunSeam } from './page-driver.ts';

/* The browsers of this machine. */
export function systemBrowserRuns(): BrowserRunSeam {
    return {
        engines: {
            chrome: new ChromeEngine(findChrome),
            firefox: new FirefoxEngine(findFirefox),
            webkit: { launch: async () => null }
        },
        resolve: SYSTEM_SOCKS_DEPS.resolve,
        isLocal: (address) => isLocalAddress(address),
        writeShot,
        clearLeftovers
    };
}
