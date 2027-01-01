import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { FsReadBinary } from '@ruimte/contracts';
import { act, type ReactNode } from 'react';
import { FileScroll } from '@/files/FileScroll';
import { ImageFile } from '@/files/ImageFile';
import { MarkdownDocument } from '@/files/MarkdownDocument';
import { useToasts } from '@/state/toasts';
import { fileSource } from '@/surface/panels/file-source';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { windowWorkspace } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { menuItem, menuItemNamed } from '../../testing/dom-helpers';
import { fakeClipboard } from '../../testing/fake-clipboard';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const READ: FsReadBinary = { kind: 'binary', mime: 'image/png', size: 3, mtime: 1 };

let workspace: FakeWorkspace;
let page: Mounted;
let clipboard: ReturnType<typeof fakeClipboard>;
let fetchBefore: typeof fetch;
let answer: () => Response;

beforeEach(async () => {
    fetchBefore = globalThis.fetch;
    answer = () => new Response(new Blob(['png'], { type: 'image/png' }));
    globalThis.fetch = (async () => answer()) as unknown as typeof fetch;
    clipboard = fakeClipboard();
    workspace = await openFakeWorkspace(new FakeMachine(), { views: [] }, { activeViewId: null, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    clipboard.restore();
    globalThis.fetch = fetchBefore;
});

async function draw(children: ReactNode): Promise<void> {
    await page.render(<ConnectionProvider connection={windowWorkspace()!.connection}>{children}</ConnectionProvider>);
}

async function rightClick(element: Element): Promise<void> {
    await act(async () => {
        element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 2 }));
    });
}

describe('copying a picture', () => {
    test('a picture in the files panel copies from its bar', async () => {
        await draw(<ImageFile source={fileSource('/work/atlas/a.png')} name="a.png" read={READ} />);
        await until(() => page.host.querySelector('img') !== null);
        await act(async () => page.host.querySelector<HTMLElement>('[aria-label="Copy image"]')!.click());

        expect(clipboard.writes).toHaveLength(1);
        expect((await clipboard.writes[0]![0]!['image/png'])!.type).toBe('image/png');
    });

    test('a picture with a menu of its own offers Copy image over it', async () => {
        await draw(<ImageFile source={fileSource('/work/atlas/a.png')} name="a.png" read={READ} menu={<span>Around it</span>} />);
        await until(() => page.host.querySelector('img') !== null);
        await rightClick(page.host.querySelector('img')!);

        expect(menuItem('Copy image')).not.toBeNull();
    });

    test('a picture that cannot be read says why', async () => {
        answer = () => new Response(null, { status: 404 });
        clipboard.restore();
        // A real clipboard waits for the bytes and refuses when they never come.
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { write: async ([item]: [{ entries: Record<string, Promise<Blob>> }]) => void (await item.entries['image/png']) }
        });
        const itemBefore = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
        (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
            readonly entries: Record<string, Promise<Blob>>;

            constructor(entries: Record<string, Promise<Blob>>) {
                this.entries = entries;
            }
        };
        try {
            await draw(<ImageFile source={fileSource('/work/atlas/a.png')} name="a.png" read={READ} />);
            await until(() => page.host.querySelector('img') !== null);
            await act(async () => page.host.querySelector<HTMLElement>('[aria-label="Copy image"]')!.click());
            await until(() => useToasts.getState().toasts.some((toast) => toast.title === 'Could not copy the image' && toast.description === 'HTTP 404'));
        } finally {
            (globalThis as { ClipboardItem?: unknown }).ClipboardItem = itemBefore;
        }
    });
});

describe('a right-click in a markdown file', () => {
    async function drawMarkdown(): Promise<void> {
        await draw(
            <FileScroll>
                <MarkdownDocument
                    path="/work/atlas/README.md"
                    text={'Words, [the docs](https://example.com/docs)\n\n![A house](https://example.com/house.png)'}
                />
            </FileScroll>
        );
    }

    test('copies the address of the link under it', async () => {
        await drawMarkdown();
        await rightClick(page.host.querySelector('a[href="https://example.com/docs"]')!);
        await act(async () => menuItemNamed('Copy link')!.click());

        expect(clipboard.texts).toEqual(['https://example.com/docs']);
    });

    test('copies the picture under it, and offers neither on plain words', async () => {
        await drawMarkdown();
        await rightClick(page.host.querySelector('p')!);
        expect(menuItemNamed('Copy link')).toBeNull();
        expect(menuItemNamed('Copy image')).toBeNull();

        await rightClick(page.host.querySelector('img')!);
        await act(async () => menuItemNamed('Copy image')!.click());
        expect(clipboard.writes).toHaveLength(1);
    });
});
