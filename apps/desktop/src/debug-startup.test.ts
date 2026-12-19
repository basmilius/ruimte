import { expect, test } from 'bun:test';
import { allowsDesktopStartup } from './debug-startup';

test('packaged starts refuse Chromium debugging and the Node inspector before app readiness', () => {
    for (const flag of ['--remote-debugging-port=0', '--remote-debugging-port', '--remote-debugging-pipe', '--inspect', '--inspect-brk=0', '--inspect-wait']) {
        expect(allowsDesktopStartup(true, ['Ruimte', flag], () => false)).toBe(false);
    }
    expect(allowsDesktopStartup(true, ['Ruimte'], (name) => name === 'remote-debugging-port')).toBe(false);
    expect(allowsDesktopStartup(true, ['Ruimte', '--user-data-dir=/tmp/ruimte'], () => false)).toBe(true);
    expect(allowsDesktopStartup(false, ['Electron', '--inspect'], () => false)).toBe(true);
});
