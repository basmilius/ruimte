import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { ViewsPane } from '@/settings/panes/ViewsPane';
import { useSettings } from '@/state/settings';
import { mount, until, type Mounted } from '../../../testing/dom';

let page: Mounted;

beforeEach(async () => {
    await act(async () => useSettings.getState().update({ canvasRenderDistance: 'standard', sidebarNodeSort: 'canvas', sidebarNodeSortThen: 'recent' }));
});

afterEach(async () => {
    await page.unmount();
    await act(async () => useSettings.getState().update({ canvasRenderDistance: 'standard', sidebarNodeSort: 'canvas', sidebarNodeSortThen: 'recent' }));
});

describe('Settings > Views > Canvas > Order in the sidebar', () => {
    const row = (label: string) =>
        [...document.querySelectorAll<HTMLElement>('*')].some((element) => element.childElementCount === 0 && element.textContent === label);

    test('sits under Canvas and asks for the order within a kind or status only when there is one', async () => {
        page = mount();
        await page.render(<ViewsPane />);
        await until(() => row('Order in the sidebar'));
        expect(row('Within a kind or status')).toBe(false);

        await act(async () => useSettings.getState().update({ sidebarNodeSort: 'status' }));
        await until(() => row('Within a kind or status'));
        await act(async () => useSettings.getState().update({ sidebarNodeSort: 'name' }));
        await until(() => !row('Within a kind or status'));
    });
});
