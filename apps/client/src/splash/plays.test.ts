import { describe, expect, test } from 'bun:test';
import { playsSplash, type SplashStart } from '@/splash/plays';

const browser: SplashStart = { shell: null, path: '/', search: '', navigation: 'navigate' };
const desktop: SplashStart = { shell: { splash: true }, path: '/', search: '?project=local%3Aatlas', navigation: 'navigate' };

describe('the starts that play the splash screen', () => {
    test('a cold start of the desktop app, also one that brings back a project', () => {
        expect(playsSplash(desktop)).toBe(true);
    });

    test('no later window, and none of a shell from before the splash screen', () => {
        expect(playsSplash({ ...desktop, shell: { splash: false } })).toBe(false);
        expect(playsSplash({ ...desktop, shell: {} })).toBe(false);
    });

    test('in a browser only the bare address', () => {
        expect(playsSplash(browser)).toBe(true);
        expect(playsSplash({ ...browser, path: '/link' })).toBe(false);
        expect(playsSplash({ ...browser, search: '?project=studio%3Aatlas' })).toBe(false);
    });

    test('no reload and no way back', () => {
        for (const navigation of ['reload', 'back_forward'] as const) {
            expect(playsSplash({ ...browser, navigation })).toBe(false);
            expect(playsSplash({ ...desktop, navigation })).toBe(false);
        }
    });
});
