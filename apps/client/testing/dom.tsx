import { expect } from 'bun:test';
import { ChatHostProvider } from '@adecore/agents-react';
import { isApplePlatform, UIProvider } from '@adecore/ui';
import i18next from 'i18next';
import { act, Profiler, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from '@/App';
import { CHAT_HOST } from '@/chat/host';
import { configureClient } from '@/wiring/client-config';
import { installClientHooks } from '@/wiring/client-hooks';
import { ChatScopeProvider } from '@/workspace/ChatScopeProvider';
import { menuItem } from './dom-helpers';
import { closedAfterTest, currentTest, waitTurn } from './test-scope';

/*
 * Once for the process, before any chat store is read: the wiring `wireClient` installs before its start steps. A
 * workspace's wiring comes only with the `WorkspaceShell` chunk, as in the app. The start steps stay out, since they
 * open the machines and the last project a test opens itself.
 */
installClientHooks();

/* What a shortcut's Mod is on this platform, for `pressKey`. */
export const MOD = isApplePlatform() ? { metaKey: true } : { ctrlKey: true };
configureClient();

/*
 * Lets what a fake machine answered and what React drew from it land. Bounded by turns of the event
 * loop rather than by a clock, so a slow machine waits longer and a missing answer still fails. A test
 * that ran out of time stops here, before it acts beside the next one (`test-scope.ts`). A turn waits
 * at least a millisecond: Bun runs a timer of no delay almost at once, so 200 such turns would end
 * before a debounce or a tooltip's delay in the code under test.
 */
export async function until(condition: () => boolean): Promise<void> {
    const test = currentTest();
    for (let turn = 0; turn < 200 && !condition() && currentTest() === test; turn++) {
        await waitTurn(
            act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 1));
            })
        );
    }
    if (currentTest() !== test) {
        throw new Error('The test ended while it waited');
    }
    expect(condition()).toBe(true);
}

/* `until` waits on a timer, which a fake clock never runs on its own; this waits on turns of the event loop instead. */
export async function untilUnderFakeClock(condition: () => boolean): Promise<void> {
    for (let turn = 0; turn < 200 && !condition(); turn++) {
        await act(async () => {
            await new Promise((resolve) => setImmediate(resolve));
        });
    }

    expect(condition()).toBe(true);
}

/* Until the machine hears nothing new for a while, counted in turns of the event loop rather than by a clock. */
export async function quiet(machine: { readonly sent: readonly unknown[] }): Promise<void> {
    let seen = -1;
    for (let round = 0; round < 50 && seen !== machine.sent.length; round++) {
        seen = machine.sent.length;
        for (let i = 0; i < 5; i++) {
            await until(() => true);
        }
    }
}

export interface Mounted {
    host: HTMLElement;
    /* `element` with the providers the app puts around everything. */
    render(element: ReactNode): Promise<void>;
    /* The whole window, the way `main.tsx` draws it, with `beside` next to it and `onCommit` after everything React draws of the app. */
    renderApp(beside?: ReactNode, onCommit?: () => void): Promise<void>;
    unmount(): Promise<void>;
}

/* A root of its own in the page, unmounted after the test if the test did not. */
export function mount(): Mounted {
    const host = document.createElement('div');
    document.body.append(host);
    const root: Root = createRoot(host);
    const unmount = closedAfterTest(async () => {
        await act(async () => root.unmount());
        host.remove();
    });
    return {
        host,
        render: async (element) => {
            await act(async () => {
                root.render(
                    <UIProvider i18n={i18next}>
                        <ChatHostProvider host={CHAT_HOST}>
                            <ChatScopeProvider>{element}</ChatScopeProvider>
                        </ChatHostProvider>
                    </UIProvider>
                );
            });
        },
        renderApp: async (beside, onCommit) => {
            await act(async () => {
                root.render(
                    <ChatHostProvider host={CHAT_HOST}>
                        {onCommit === undefined ? (
                            <App />
                        ) : (
                            <Profiler id="app" onRender={onCommit}>
                                <App />
                            </Profiler>
                        )}
                        {beside !== undefined && <UIProvider i18n={i18next}>{beside}</UIProvider>}
                    </ChatHostProvider>
                );
            });
        },
        unmount
    };
}

export async function resizeWindow(width: number, height = 800): Promise<void> {
    await act(async () => {
        (window as unknown as { happyDOM: { setViewport(viewport: { width: number; height: number }): void } }).happyDOM.setViewport({ width, height });
        window.dispatchEvent(new Event('resize'));
    });
}

/* The physical key a US layout puts a letter or a digit on, which is what a shortcut matches. */
function codeOf(key: string): string {
    if (/^[a-z]$/i.test(key)) {
        return `Key${key.toUpperCase()}`;
    }
    return /^[0-9]$/.test(key) ? `Digit${key}` : key;
}

export async function pressKey(
    target: Element,
    key: string,
    modifiers: Partial<Pick<KeyboardEventInit, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'repeat' | 'isComposing'>> = {}
): Promise<void> {
    await act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, code: codeOf(key), bubbles: true, cancelable: true, ...modifiers }));
    });
}

/* The shortcut that goes to the next node that needs you. */
export async function pressNextNeedsYou(): Promise<void> {
    const apple = isApplePlatform();
    await pressKey(document.body, 'p', { altKey: true, metaKey: apple, ctrlKey: !apple });
}

export async function clickOn(element: Element | null): Promise<void> {
    expect(element).not.toBeNull();
    await act(async () => {
        (element as HTMLElement).click();
    });
}

function foldedToolGroups(host: Element): HTMLElement[] {
    return ([...host.querySelectorAll('button[aria-expanded="false"]')] as HTMLElement[]).filter(
        (button) => button.classList.contains('group/line') && button.closest('[data-find-item]') === null
    );
}

/* Unfolds the tool groups of a thread until the row of `itemId` is drawn; a thread folds even a single call. */
export async function openToolCall(host: Element, itemId: string): Promise<void> {
    const row = (): Element | null => host.querySelector(`[data-find-item="${itemId}"]`);
    await until(() => row() !== null || foldedToolGroups(host).length > 0);
    for (const button of foldedToolGroups(host)) {
        await clickOn(button);
    }
    await until(() => row() !== null);
}

export async function openSubmenu(label: string): Promise<void> {
    const before = document.querySelectorAll('[role="menu"]').length;
    const trigger =
        ([...document.querySelectorAll('[role="menuitem"][aria-haspopup]')] as HTMLElement[]).find((item) => item.textContent?.includes(label)) ?? null;
    await clickOn(trigger);
    await until(() => document.querySelectorAll('[role="menu"]').length > before);
}

/* Presses Escape until no menu is open, a submenu at a time. */
export async function closeMenus(): Promise<void> {
    while (document.querySelector('[role="menu"]') !== null) {
        await pressKey([...document.querySelectorAll('[role="menu"]')].at(-1)!, 'Escape');
    }
}

export async function openFilters(): Promise<void> {
    await clickOn(document.querySelector('button[aria-label="Filters"]'));
    await until(() => document.querySelector('[role="menu"]') !== null);
}

/* A pick leaves the menu open for the next filter, so this closes it. */
export async function filterBy(title: string, choice: string): Promise<void> {
    await openFilters();
    await openSubmenu(title);
    await clickOn(menuItem(choice, 'menuitemradio'));
    await closeMenus();
}

/* Drags `from` onto `to` and drops it there, with one `DataTransfer` for the whole drag. */
export async function drag(from: Element, to: Element): Promise<void> {
    const dataTransfer = new DataTransfer();
    const fire = (target: Element, type: string): void => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
        target.dispatchEvent(event);
    };

    await act(async () => {
        fire(from, 'dragstart');
        fire(to, 'dragover');
        fire(to, 'drop');
        fire(from, 'dragend');
    });
}

/*
 * Gives the elements `height` names the height happy-dom never lays out, and returns what puts it back.
 * A virtualized thread reads its viewport from `clientHeight` and its rows from `offsetHeight`, so both answer.
 */
export function layOut(height: (element: HTMLElement) => number | null): () => void {
    const restores = (['offsetHeight', 'clientHeight'] as const).map((property) => {
        const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, property);
        const inherited = own ?? Object.getOwnPropertyDescriptor(Element.prototype, property);
        Object.defineProperty(HTMLElement.prototype, property, {
            configurable: true,
            get(this: HTMLElement) {
                return height(this) ?? inherited?.get?.call(this) ?? 0;
            }
        });
        return () => {
            if (own === undefined) {
                delete (HTMLElement.prototype as Partial<Record<typeof property, number>>)[property];
            } else {
                Object.defineProperty(HTMLElement.prototype, property, own);
            }
        };
    });
    return () => {
        for (const restore of restores) {
            restore();
        }
    };
}

/* A chat's scroller 800 high; without a height of its own the virtualized thread shows no row at all. */
export function layOutChat(): () => void {
    return layOut((element) => (element.classList.contains('chat-scroll') ? 800 : null));
}
