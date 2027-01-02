import { expect, test } from 'bun:test';
import i18next from 'i18next';
import { useSettings } from '@/state/settings';
import { chooseLanguage } from './index';

test('a language picked back while the other one loads stays the one that shows', async () => {
    const { language } = useSettings.getState();
    const shown = i18next.language;

    try {
        await Promise.all([chooseLanguage('nl'), chooseLanguage('en')]);
        expect(i18next.language).toBe('en');
    } finally {
        useSettings.getState().update({ language });
        await i18next.changeLanguage(shown);
    }
});
