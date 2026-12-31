import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { useUi } from '@/state/ui';
import { mount, until, type Mounted } from '../../../testing/dom';
import { everything } from '../../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';

let page: Mounted;
let release: () => void;

beforeEach(async () => {
    release = connectFakeMachine(new FakeMachine());
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => useUi.getState().setSettings({ open: false }));
    await page.unmount();
    release();
});

test('About shows a picture of the galaxy where WebGL is missing, and its rows over it', async () => {
    await act(async () => useUi.getState().setSettings({ open: true, section: 'about' }));
    await until(() => document.querySelector('img[src*="about-sky"]') !== null);
    expect(document.querySelector('[role="dialog"] canvas')).toBeNull();
    expect(everything()).toContain('Source on GitHub');
});
