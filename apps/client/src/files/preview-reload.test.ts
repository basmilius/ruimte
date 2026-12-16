import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { changeTouchesPage, coalesced, PREVIEW_RELOAD_MS } from './preview-reload';

describe('changeTouchesPage', () => {
    test.each([
        ['the page itself', '/work/screens/home.html', true],
        ['the folder', '/work/screens', true],
        ['a stylesheet beside it', '/work/screens/style.css', true],
        ['a script beside it', '/work/screens/app.js', true],
        ['an image in a subfolder', '/work/screens/img/logo.png', true],
        ['a page in a subfolder', '/work/screens/parts/header.html', true],
        ['another page beside it', '/work/screens/settings.html', false],
        ['another .htm page beside it, in capitals', '/work/screens/OLD.HTM', false],
        ['a file outside its folder', '/work/other/style.css', false],
        ['the parent folder', '/work', false]
    ])('%s', (_label, changed, touches) => {
        expect(changeTouchesPage('/work/screens/home.html', changed)).toBe(touches);
    });

    test('a Windows path', () => {
        expect(changeTouchesPage('C:\\work\\home.html', 'C:\\work\\site.css')).toBe(true);
        expect(changeTouchesPage('C:\\work\\home.html', 'C:\\work\\about.html')).toBe(false);
    });
});

describe('coalesced', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('requests within the window run once, after it', () => {
        let runs = 0;
        const reload = coalesced(() => runs++, PREVIEW_RELOAD_MS);

        reload.request();
        jest.advanceTimersByTime(PREVIEW_RELOAD_MS - 1);
        reload.request();
        reload.request();
        expect(runs).toBe(0);

        jest.advanceTimersByTime(1);
        expect(runs).toBe(1);

        jest.advanceTimersByTime(PREVIEW_RELOAD_MS * 2);
        expect(runs).toBe(1);
    });

    test('a request after the run starts a new window', () => {
        let runs = 0;
        const reload = coalesced(() => runs++, PREVIEW_RELOAD_MS);

        reload.request();
        jest.advanceTimersByTime(PREVIEW_RELOAD_MS);
        reload.request();
        jest.advanceTimersByTime(PREVIEW_RELOAD_MS);
        expect(runs).toBe(2);
    });

    test('a cancelled request never runs', () => {
        let runs = 0;
        const reload = coalesced(() => runs++, PREVIEW_RELOAD_MS);

        reload.request();
        reload.cancel();
        jest.advanceTimersByTime(PREVIEW_RELOAD_MS);
        expect(runs).toBe(0);
    });
});
