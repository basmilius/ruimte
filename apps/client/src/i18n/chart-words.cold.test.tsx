import { afterEach, beforeEach, expect, test } from 'bun:test';
import { CHARTS_NAMESPACE, SeriesLegend } from '@adecore/charts';
import i18next from 'i18next';
import { act } from 'react';
import { chooseLanguage, initI18n } from '@/i18n';
import { useSettings } from '@/state/settings';
import { mount } from '../../testing/dom';

// Cold, since `initI18n` starts i18next over with only the words the app loads, not those of the test preload.
let language: string;

beforeEach(async () => {
    language = useSettings.getState().language;
    useSettings.getState().update({ language: 'en' });
    await initI18n();
});

afterEach(() => useSettings.getState().update({ language }));

test('a chart speaks the language of the app, also after a switch while it is on screen', async () => {
    const page = mount();
    await page.render(<SeriesLegend items={[]} label="Models" hidden={[]} onHiddenChange={() => undefined} />);
    expect(page.host.textContent).toBe('Nothing matches.');

    await act(async () => chooseLanguage('nl'));
    expect(page.host.textContent).toBe('Niets gevonden.');

    await act(async () => chooseLanguage('en'));
    expect(page.host.textContent).toBe('Nothing matches.');
    await page.unmount();
});

test('the app names the namespace of the charts as the package does', () => {
    expect(i18next.options.ns).toContain(CHARTS_NAMESPACE);
});
