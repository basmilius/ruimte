import { writeShot } from '../shots.ts';
import { isLocalAddress } from '../visuals/local-address.ts';
import { SYSTEM_SOCKS_DEPS } from '../visuals/socks-proxy.ts';
import { ChromeEngine } from './chrome/driver.ts';
import { findChrome } from './chrome/locate.ts';
import { clearChromeLeftovers } from './chrome/process.ts';
import type { BrowserRunSeam } from './page-driver.ts';

/* The browsers of this machine. */
export function systemBrowserRuns(): BrowserRunSeam {
    return {
        chrome: new ChromeEngine(findChrome),
        resolve: SYSTEM_SOCKS_DEPS.resolve,
        isLocal: (address) => isLocalAddress(address),
        writeShot,
        clearLeftovers: clearChromeLeftovers
    };
}
