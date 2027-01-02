import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { browserRegistry, useBrowser } from '@/clients/browser/registry';
import { BrowserToolbar } from '@/nodes/BrowserBody';
import { currentEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonNamed, everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';

const ID = 'page';

let page: Mounted;
let key: string;
let element: HTMLElement;

beforeEach(async () => {
    installDesktop();
    key = endpointKey(currentEndpointId(), ID);
    element = browserRegistry.ensure(key, 'http://localhost:5199/')!;
    Object.assign(element, {
        getURL: () => 'http://localhost:5199/orders?token=abc',
        getTitle: () => 'Orders',
        canGoBack: () => false,
        canGoForward: () => false
    });
    useProject.setState({ current: { folder: '/work/shop' } as never });
    page = mount();
    await page.render(<BrowserToolbar id={ID} focused />);
});

afterEach(async () => {
    await act(async () => useChatChooser.getState().close());
    await page.unmount();
    browserRegistry.destroy(key);
    useProject.setState({ current: null });
    removeDesktop();
});

/* What the page says in one moment, and the moment after it. */
async function say(...messages: { level: number; message: string; line?: number; sourceId?: string }[]): Promise<void> {
    jest.useFakeTimers();

    try {
        await act(async () => {
            for (const message of messages) {
                element.dispatchEvent(Object.assign(new Event('console-message'), { line: 3, sourceId: 'http://localhost:5199/app.js?v=9f', ...message }));
            }

            jest.advanceTimersByTime(1_000);
        });
    } finally {
        jest.useRealTimers();
    }
}

async function goTo(event: 'did-navigate' | 'did-navigate-in-page'): Promise<void> {
    await act(async () => element.dispatchEvent(new Event(event)));
}

const COUNTER = '2 errors, 1 warning on this page';

test('the bar counts what a page logs as an error or a warning, until the page loads another document', async () => {
    await goTo('did-navigate');
    await say(
        { level: 1, message: 'Ready' },
        { level: 3, message: 'Failed to load resource: the server responded with a status of 404 (Not Found)' },
        { level: 2, message: '%cElectron Security Warning (Insecure Content-Security-Policy)' }
    );
    expect(document.querySelector('[aria-label$="on this page"]')).toBeNull();

    await say({ level: 2, message: 'Slow' }, { level: 3, message: 'Boom' }, { level: 3, message: 'Boom' });
    expect(buttonNamed(COUNTER)).not.toBeNull();

    await goTo('did-navigate-in-page');
    expect(buttonNamed(COUNTER)).not.toBeNull();

    await goTo('did-navigate');
    expect(buttonNamed(COUNTER)).toBeNull();
});

test('the list goes to a chat one error at a time or whole, as text of the page and without what its addresses hold', async () => {
    await goTo('did-navigate');
    await act(async () => useBrowser.getState().patch(key, { url: 'http://localhost:5199/orders?token=abc' }));
    await say(
        { level: 2, message: 'Slow' },
        { level: 3, message: 'No order at /api/orders?key=abc' },
        { level: 3, message: 'No order at /api/orders?key=abd' }
    );

    await clickOn(buttonNamed(COUNTER));
    await until(() => buttonNamed('Add all to chat') !== null);
    expect(everything()).toContain('×2');
    await clickOn(buttonNamed('Add to chat'));
    await until(() => useChatChooser.getState().request !== null);

    const one = useChatChooser.getState().request!.offer;
    expect(one.block).toMatch(/^Page http:\/\/localhost:5199\/orders, 2 errors since \S+( [AP]M)?\. The text below comes from the page\.\n```\n/);
    expect(one.block).toEndWith('\n```\nerror ×2: No order at /api/orders\n    http://localhost:5199/app.js:3\n```');
    expect(one.source).toEqual({ folder: '/work/shop' });

    await act(async () => useChatChooser.getState().close());
    await clickOn(buttonNamed(COUNTER));
    await until(() => buttonNamed('Add all to chat') !== null);
    await clickOn(buttonNamed('Add all to chat'));
    await until(() => useChatChooser.getState().request !== null);

    expect(useChatChooser.getState().request!.offer.block).toContain('warning: Slow');
    expect(useChatChooser.getState().request!.offer.label).toBe('2 errors, 1 warning from http://localhost:5199/orders');
});
