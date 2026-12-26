import { describe, expect, test } from 'bun:test';
import { visualHostFor } from './visuals';

function hostAt(origin: string) {
    const opened: string[] = [];

    return { opened, host: visualHostFor(origin, (url) => opened.push(url)) };
}

describe('the visuals of a thread', () => {
    test("are drawn in the host page on the page's own origin, wherever it is served", () => {
        expect(hostAt('https://station.ruimte.app').host.frameUrl).toBe('https://station.ruimte.app/__visual/');
        expect(hostAt('app://ruimte').host.frameUrl).toBe('app://ruimte/__visual/');
    });

    test('open a link to the web', () => {
        const { opened, host } = hostAt('app://ruimte');
        host.openLink('https://example.com/docs');
        host.openLink('http://example.com/');
        expect(opened).toEqual(['https://example.com/docs', 'http://example.com/']);
    });

    test('never open anything but the web', () => {
        const { opened, host } = hostAt('app://ruimte');

        for (const url of ['javascript:alert(1)', 'file:///etc/hosts', 'data:text/html,x', '/__visual/', 'mailto:a@example.com']) {
            host.openLink(url);
        }

        expect(opened).toEqual([]);
    });
});
