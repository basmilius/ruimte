import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { REQUEST_SCHEMAS, type FsEntry, type ProjectView, type RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { DESIGN_METHODS } from '@/design/design-protocol';
import { useDesignChat } from '@/state/design-chat';
import { useDocument } from '@/state/document';
import { TransportError } from '@/transport-api/transport';
import { chatInfoOf } from '../../testing/chat-info';
import { FOLDER, page } from '../../testing/design-folder';
import { clickOn, layOutChat, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const DESIGN: ProjectView = { kind: 'design', id: 'pricing', name: 'Pricing', path: 'pricing', node: { provider: 'claude' } };

const EVERY_REQUEST = Object.keys(REQUEST_SCHEMAS) as RequestType[];

const PAGES = [page('1a Calm.html', 100), page('2a Dense.html', 300), page('1b Bold.html', 200)];

let machine: FakeMachine;
let workspace: FakeWorkspace;
let mounted: Mounted;
let restoreLayout: () => void;
// What the design folder holds, which a test changes as a delete or the chat would.
let listing: FsEntry[];
// The error the machine answers the folder's listing with, as an unreadable or missing folder does.
let listError: TransportError | null;

beforeEach(async () => {
    localStorage.clear();
    useDesignChat.setState({ picked: {}, listing: {}, pages: {}, cameras: {} });
    restoreLayout = layOutChat();
    listing = PAGES;
    machine = new FakeMachine();
    // A machine from before `design.page`, so the page is built here from the files it reads; the tests of that request turn it on.
    machine.answersOnly(EVERY_REQUEST.filter((type) => type !== 'design.page'));
    listError = null;
    machine.answer('fs.list', ({ path }) => {
        if (path === FOLDER && listError !== null) {
            throw listError;
        }

        return { path, entries: path === FOLDER ? listing : [], truncated: false };
    });
    machine.answer('fs.delete', () => ({}) as never);
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    workspace = await openFakeWorkspace(machine, { views: [DESIGN] }, { activeViewId: DESIGN.id, views: {} });
    mounted = mount();
    await mounted.renderApp();
});

afterEach(async () => {
    await mounted.unmount();
    workspace.close();
    restoreLayout();
});

function shownPage(): string | null {
    const trigger = mounted.host.querySelector<HTMLButtonElement>('button[aria-label^="Page: "]');

    return trigger?.getAttribute('aria-label')?.slice('Page: '.length) ?? null;
}

function button(label: string): HTMLElement | null {
    return (
        document.querySelector<HTMLElement>(`[aria-label="${label}"]`) ??
        [...document.querySelectorAll<HTMLElement>('button')].find((each) => each.textContent === label) ??
        null
    );
}

async function remount(): Promise<void> {
    await mounted.unmount();
    mounted = mount();
    await mounted.renderApp();
}

interface Posted {
    method: string;
    params?: { styles?: object; [name: string]: unknown };
}

const ELEMENT = {
    selector: 'body > h1:nth-of-type(1)',
    option: null,
    name: 'h1',
    html: '<h1>Pricing</h1>',
    text: 'Pricing',
    rect: { x: 0, y: 0, width: 100, height: 20 },
    style: { fontSize: '16px' }
};

/* A stand-in beside the real frame, which waits for a measured width this DOM never has: what it was told, and what it says. */
async function standInPage(): Promise<{ stand: HTMLIFrameElement; posted: Posted[]; say(method: string, params: object): Promise<void> }> {
    await until(() => shownPage() === '2a Dense');

    const posted: Posted[] = [];
    const frame = { postMessage: (message: Posted) => posted.push(message) };
    const stand = document.createElement('iframe');

    Object.defineProperty(stand, 'contentWindow', { value: frame });
    mounted.host.querySelector('button[aria-label^="Page: "]')?.parentElement?.nextElementSibling?.prepend(stand);

    return {
        stand,
        posted,
        say: (method, params) =>
            act(async () => {
                window.dispatchEvent(new MessageEvent('message', { source: frame as never, data: { jsonrpc: '2.0', method, params } }));
            })
    };
}

async function comment(say: (method: string, params: object) => Promise<void>, text: string): Promise<void> {
    await say(DESIGN_METHODS.pick, { tool: 'comment', element: ELEMENT });
    await until(() => document.querySelector('textarea[placeholder="What should change here?"]') !== null);
    await typeInto(document.querySelector<HTMLTextAreaElement>('textarea[placeholder="What should change here?"]')!, text);
    await clickOn(button('Add comment'));
}

describe('a design view', () => {
    test('gives a page the camera a person left it at when the view opens again', async () => {
        const camera = { x: -120, y: 40, zoom: 0.5 };
        const before = await standInPage();

        await before.say(DESIGN_METHODS.camera, camera);
        await remount();

        const { posted, say } = await standInPage();

        await say(DESIGN_METHODS.ready, { canvas: true, tweaks: null });

        expect(posted.find((message) => message.method === DESIGN_METHODS.camera)?.params).toEqual(camera);
    });

    test('moves a board by a drag the page hands over, and draws it back into the page', async () => {
        const { posted, say } = await standInPage();

        await say(DESIGN_METHODS.ready, { canvas: true, tweaks: null, camera: { x: 48, y: 48, zoom: 1 } });
        await say(DESIGN_METHODS.pan, { dx: 30, dy: -10 });

        expect(posted.filter((message) => message.method === DESIGN_METHODS.camera).at(-1)?.params).toEqual({ x: 78, y: 38, zoom: 1 });
    });

    test('a press in the page focuses its cell and leaves the keyboard in the page', async () => {
        const { stand, say } = await standInPage();

        act(() => useDocument.getState().setBodyFocused(false));
        await say(DESIGN_METHODS.press, {});

        expect(useDocument.getState().bodyFocused).toBe(true);
        expect(document.activeElement).toBe(stand);
    });

    test('says why a page larger than a page may be does not show', async () => {
        machine.answer('fs.read', () => ({ kind: 'too-large' as const, size: 17 * 1024 * 1024, mtime: 300 }));
        await remount();

        await until(() => mounted.host.textContent?.includes('The limit is') === true);

        expect(mounted.host.textContent).toContain('Could not show 2a Dense.html');
    });

    test('reads a page past what one frame carries as bytes', async () => {
        const html = `<!doctype html><title>Large</title>${'x'.repeat(16)}`;
        const fetched = spyOn(globalThis, 'fetch').mockImplementation((async () => new Response(html)) as unknown as typeof fetch);

        machine.answer('fs.read', () => ({ kind: 'too-large' as const, size: 3 * 1024 * 1024, mtime: 300 }));
        await remount();

        await until(() => fetched.mock.calls.length > 0 && mounted.host.querySelector('[role="progressbar"]') === null);

        expect(mounted.host.textContent).not.toContain('Could not show');
        expect(machine.requests('design.page')).toEqual([]);
        fetched.mockRestore();
    });

    test('reads a page again after it failed, from the button that says so', async () => {
        let reads = 0;

        machine.answer('fs.read', () => {
            reads += 1;

            if (reads === 1) {
                throw new Error('The line dropped');
            }

            return { kind: 'text' as const, text: '<p>a page</p>', encoding: 'utf-8' as const, size: 13, mtime: 300 };
        });
        await remount();

        await until(() => mounted.host.textContent?.includes('The line dropped') === true);
        await clickOn(button('Read again')!);
        await until(() => reads === 2 && mounted.host.textContent?.includes('The line dropped') === false);

        expect(reads).toBe(2);
    });

    test('says a folder that cannot be read could not be read, not that the design has no pages', async () => {
        listError = new TransportError('not-readable', 'That folder cannot be read');
        await remount();

        await until(() => mounted.host.textContent?.includes('The pages could not be read') === true);

        expect(mounted.host.textContent).toContain('That folder cannot be read');
        expect(mounted.host.textContent).not.toContain('No pages yet');

        listError = null;
        await clickOn(button('Read again'));
        await until(() => shownPage() === '2a Dense');

        expect(mounted.host.textContent).not.toContain('The pages could not be read');
    });

    test('keeps the pages shown when a refresh fails, with the failure and a way to try again', async () => {
        await until(() => shownPage() === '2a Dense');

        listError = new TransportError('not-readable', 'That folder cannot be read');
        await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: [FOLDER] }));
        await until(() => mounted.host.textContent?.includes('The pages could not be read') === true);

        expect(shownPage()).toBe('2a Dense');
        expect(mounted.host.textContent).not.toContain('No pages yet');

        listError = null;
        await clickOn(button('Try again'));
        await until(() => mounted.host.textContent?.includes('The pages could not be read') === false);

        expect(shownPage()).toBe('2a Dense');
    });

    test('shows an empty design for a folder that is not there yet', async () => {
        listError = new TransportError('not-found', 'That folder is not there');
        await remount();

        await until(() => mounted.host.textContent?.includes('No pages yet') === true);

        expect(mounted.host.textContent).not.toContain('The pages could not be read');
    });

    test('moves a page to the trash from its row in the menu, and then shows the page worked on before it', async () => {
        await until(() => shownPage() === '2a Dense');

        await clickOn(mounted.host.querySelector('button[aria-label="Page: 2a Dense"]'));
        await until(() => button('Delete 2a Dense') !== null);
        await clickOn(button('Delete 2a Dense'));
        await until(() => button('Move to trash') !== null);
        await clickOn(button('Move to trash'));
        await until(() => machine.requests('fs.delete').length > 0);

        expect(machine.requests('fs.delete').map((request) => request.path)).toEqual([`${FOLDER}/2a Dense.html`]);

        listing = PAGES.filter((entry) => entry.name !== '2a Dense.html');
        await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: [FOLDER] }));
        await until(() => shownPage() === '1b Bold');
    });

    test('shows a page the chat makes, also over a page a person picked', async () => {
        await until(() => shownPage() === '2a Dense');
        await clickOn(mounted.host.querySelector('button[aria-label="Page: 2a Dense"]'));
        await until(() => button('1a Calm') !== null);
        await clickOn(document.querySelector('[aria-label="1a Calm"] [role="menuitem"]'));
        await until(() => shownPage() === '1a Calm');

        listing = [...PAGES, page('3a Airy.html', 400)];
        await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: [FOLDER] }));
        await until(() => shownPage() === '3a Airy');
    });

    test('stays on the page while a comment on it waits to be sent', async () => {
        const { say } = await standInPage();

        await clickOn(button('Comment'));
        await comment(say, 'Make it larger');
        await until(() => button('Send 1 comment') !== null);

        listing = [...PAGES, page('3a Airy.html', 400)];
        await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: [FOLDER] }));
        await clickOn(mounted.host.querySelector('button[aria-label="Page: 2a Dense"]'));
        await until(() => button('3a Airy') !== null);

        expect(shownPage()).toBe('2a Dense');
    });
});

describe('a design view on a machine that builds its pages', () => {
    async function showAgain(): Promise<void> {
        await mounted.unmount();
        machine.answersOnly(EVERY_REQUEST);
        mounted = mount();
        await mounted.renderApp();
    }

    test('asks the machine for the page and reads it as bytes', async () => {
        const html = '<!doctype html><title>Built</title>';

        machine.answer('design.page', () => ({ kind: 'page' as const, pageId: 'page-1', size: html.length }));
        machine.answer('bytes.read', ({ offset }) => ({
            mime: 'text/html; charset=utf-8',
            size: html.length,
            version: 'page-1',
            offset,
            data: btoa(html.slice(offset))
        }));
        await showAgain();

        await until(() => machine.requests('bytes.read').length > 0 && mounted.host.querySelector('[role="progressbar"]') === null);

        expect(machine.requests('design.page')).toEqual([{ projectId: expect.any(String), designId: 'pricing', file: '2a Dense.html' }]);
        expect(machine.requests('bytes.read')[0]!.resource).toEqual({ kind: 'designPage', pageId: 'page-1' });
        expect(mounted.host.textContent).not.toContain('Could not show');
    });

    describe('when a held page is read', () => {
        const html = '<!doctype html><title>Built</title>';

        // Answers each held page's read with the error given for it, or its bytes once there is none.
        function answerReads(errors: Record<string, TransportError>): void {
            let built = 0;

            machine.answer('design.page', () => {
                built += 1;

                return { kind: 'page' as const, pageId: `page-${built}`, size: html.length };
            });
            machine.answer('bytes.read', ({ resource, offset }) => {
                const pageId = resource.kind === 'designPage' ? resource.pageId : '';
                const error = errors[pageId];

                if (error !== undefined) {
                    throw error;
                }

                return { mime: 'text/html; charset=utf-8', size: html.length, version: pageId, offset, data: btoa(html.slice(offset)) };
            });
        }

        function gone(): TransportError {
            return new TransportError('not-found', 'Not a design page this machine holds');
        }

        test('that the machine let go of already, builds it once more and shows that one', async () => {
            answerReads({ 'page-1': gone() });
            await showAgain();

            await until(() => machine.requests('design.page').length === 2 && mounted.host.querySelector('[role="progressbar"]') === null);

            expect(machine.requests('bytes.read').map((read) => read.resource)).toEqual([
                { kind: 'designPage', pageId: 'page-1' },
                { kind: 'designPage', pageId: 'page-2' }
            ]);
            expect(mounted.host.textContent).not.toContain('Could not show');
        });

        test('that is gone a second time, shows the failure', async () => {
            answerReads({ 'page-1': gone(), 'page-2': gone() });
            await showAgain();

            await until(() => mounted.host.textContent?.includes('Could not show') === true);

            expect(machine.requests('design.page')).toHaveLength(2);
            expect(mounted.host.textContent).toContain('Not a design page this machine holds');
        });

        test('that fails for another reason, shows the failure without building it again', async () => {
            answerReads({ 'page-1': new TransportError('bad-offset', 'Offset 9 is past the end') });
            await showAgain();

            await until(() => mounted.host.textContent?.includes('Could not show') === true);

            expect(machine.requests('design.page')).toHaveLength(1);
            expect(mounted.host.textContent).toContain('Offset 9 is past the end');
        });
    });

    test('says in its own words why the machine built no page', async () => {
        machine.answer('design.page', ({ file }) => ({ kind: 'too-large' as const, name: file, size: 17 * 1024 * 1024, limit: 16 * 1024 * 1024 }));
        await showAgain();

        await until(() => mounted.host.textContent?.includes('The limit is') === true);

        expect(mounted.host.textContent).toContain('Could not show 2a Dense.html');
        expect(machine.requests('bytes.read')).toEqual([]);
    });

    test.each([
        ['a kind it does not know', { kind: 'locked', name: '2a Dense.html' }],
        ['a held page it cannot read', { kind: 'page', pageId: 'page-1', size: 'large' }]
    ])('asks to update Ruimte for a result of a newer machine with %s, and reads no page', async (_name, result) => {
        machine.answerFromNewer('design.page', () => result);
        await showAgain();

        await until(() => mounted.host.textContent?.includes('Update Ruimte to see this.') === true);

        expect(machine.requests('bytes.read')).toEqual([]);
    });
});

describe('the tools of the stage', () => {
    async function pickPage(from: string, to: string): Promise<void> {
        await clickOn(mounted.host.querySelector(`button[aria-label="Page: ${from}"]`));
        await until(() => document.querySelector(`[aria-label="${to}"] [role="menuitem"]`) !== null);
        await clickOn(document.querySelector(`[aria-label="${to}"] [role="menuitem"]`));
        await until(() => shownPage() === to);
    }

    async function setFontSize(value: string): Promise<void> {
        const field = [...mounted.host.querySelectorAll('label')].find((label) => label.textContent === 'font-size');
        const input = field?.parentElement?.querySelector('input') ?? field?.querySelector('input') ?? null;

        await typeInto(input!, value);
        await pressKey(input!, 'Enter');
    }

    test('a comment stays with the page it was made on while another page is in front', async () => {
        const { say } = await standInPage();

        await clickOn(button('Comment'));
        await comment(say, 'Make it larger');
        await until(() => button('Send 1 comment') !== null);
        await pickPage('2a Dense', '1a Calm');

        expect(button('Send 1 comment')).toBeNull();

        await pickPage('1a Calm', '2a Dense');
        await clickOn(button('Send 1 comment'));
        await until(() => machine.requests('chat.send').length === 1);

        expect(JSON.stringify(machine.requests('chat.send')[0])).toContain('Comments on 2a Dense.html');
        await until(() => button('Send 1 comment') === null);
    });

    test('a comment sent from the list of chats loads the chat before it goes out', async () => {
        const { say } = await standInPage();
        const order: string[] = [];

        await clickOn(button('Comment'));
        await comment(say, 'Make it larger');
        await clickOn(button('All chats'));
        machine.answer('chat.attach', ({ chatId }) => {
            order.push('attach');

            return { info: chatInfoOf(chatId), items: [], seq: 0 } as never;
        });
        machine.answer('chat.send', () => {
            order.push('send');

            return { queued: false, turnId: 'turn-1' };
        });
        await clickOn(button('Send 1 comment'));
        await until(() => order.includes('send'));

        expect(order[0]).toBe('attach');
        expect(useDesignChat.getState().listing).toEqual({});
    });

    test('a comment made while the others are sent waits for the next send', async () => {
        const { say } = await standInPage();
        let answer = (): void => undefined;

        machine.answer('chat.send', () => new Promise((resolve) => (answer = () => resolve({ queued: false, turnId: 'turn-1' }))));
        await clickOn(button('Comment'));
        await comment(say, 'First');
        await clickOn(button('Send 1 comment'));
        await until(() => machine.requests('chat.send').length === 1);
        await comment(say, 'Second');
        await until(() => button('Send 2 comments') !== null);
        await act(async () => answer());
        await until(() => button('Send 1 comment') !== null);

        expect(machine.requests('chat.send')).toHaveLength(1);
    });

    test('a text change goes to the chat only from Edit, the last one of it included when another tool is picked', async () => {
        const { say } = await standInPage();
        const change = (after: string): Promise<void> => say(DESIGN_METHODS.text, { element: ELEMENT, before: 'Pricing', after });
        const sent = (): string[] => machine.requests('chat.send').map((request) => JSON.stringify(request));

        await change('Nobody typed this');
        expect(sent()).toEqual([]);

        await clickOn(button('Edit'));
        await change('Plans');
        await until(() => sent().length === 1);

        // The page hears of the new tool only now, and lets go of the text it still had open.
        await clickOn(button('Comment'));
        await change('Plans and prices');
        await until(() => sent().length === 2);
        expect(sent()[1]).toContain('Plans and prices');

        await change('Nobody typed this either');
        expect(sent()).toHaveLength(2);
    });

    test('a style goes back to what the page had before it was set', async () => {
        const { posted, say } = await standInPage();

        await clickOn(button('Edit'));
        await say(DESIGN_METHODS.pick, { tool: 'edit', element: ELEMENT });
        await setFontSize('20px');
        await setFontSize('16px');

        expect(posted.filter((message) => message.method === DESIGN_METHODS.style).map((message) => message.params?.styles)).toEqual([
            { 'font-size': '20px' },
            { 'font-size': '16px' }
        ]);
    });
});
