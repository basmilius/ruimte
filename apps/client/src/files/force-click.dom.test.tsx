import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { WindowPoint } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { useUi } from '@/state/ui';
import { mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, pointerEvent, removeDesktop, treeRow } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const FOLDER = '/work/atlas';
const MAIN = emptyCanvas();

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let forceClick: ((at: WindowPoint) => void) | null;
let shown: string[];

async function openFiles(thisMachine: boolean): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} }, {}, { thisMachine });
    page = mount();
    await page.renderApp();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'files' }));
    await until(() => treeRow('a.md') !== null);
}

async function press(path: string, init: PointerEventInit = {}): Promise<void> {
    await act(async () => void treeRow(path)!.dispatchEvent(pointerEvent('pointerdown', 20, 20, { composed: true, ...init })));
}

async function force(): Promise<void> {
    await act(async () => forceClick?.({ x: 20, y: 20 }));
}

async function release(path: string): Promise<void> {
    await act(async () => void treeRow(path)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true })));
}

/* Whether the page lets a drag of the row begin. */
async function drag(path: string): Promise<boolean> {
    const event = new DragEvent('dragstart', { bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(event, 'dataTransfer', { value: Object.assign(new DataTransfer(), { setDragImage: () => {} }) });
    let begins = false;
    await act(async () => {
        begins = treeRow(path)!.dispatchEvent(event);
    });

    return begins;
}

function opened(): number {
    return machine.requests('fs.read').length;
}

beforeEach(() => {
    localStorage.clear();
    forceClick = null;
    shown = [];
    installDesktop({
        previewFile: async (path) => {
            shown.push(path);

            return true;
        },
        closeFilePreview: () => {},
        trackpad: {
            haptic: () => {},
            onSmartZoom: () => () => {},
            onForceClick: (listener) => {
                forceClick = listener;

                return () => {
                    forceClick = null;
                };
            }
        }
    });
    machine = new FakeMachine();
    machine.answer('fs.list', ({ path }) => ({
        path,
        entries:
            path === FOLDER
                ? [
                      { name: 'docs', path: `${FOLDER}/docs`, kind: 'directory' as const, size: null, mtime: 0, hidden: false, ignored: false },
                      ...['a.md', 'b.md'].map((name) => ({
                          name,
                          path: `${FOLDER}/${name}`,
                          kind: 'file' as const,
                          size: 0,
                          mtime: 0,
                          hidden: false,
                          ignored: false
                      }))
                  ]
                : [],
        truncated: false
    }));
});

afterEach(async () => {
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'files' }));
    await page.unmount();
    workspace.close();
    removeDesktop();
});

test('a force click shows the file in Quick Look and selects it, and its release neither opens nor drags it', async () => {
    await openFiles(true);
    await press('a.md');
    await force();
    expect(shown).toEqual([`${FOLDER}/a.md`]);
    expect(treeRow('a.md')!.getAttribute('aria-selected')).toBe('true');

    expect(await drag('a.md')).toBe(false);
    await release('a.md');
    expect(opened()).toBe(0);

    await press('b.md');
    await force();
    await release('b.md');
    expect(shown).toEqual([`${FOLDER}/a.md`, `${FOLDER}/b.md`]);
    expect(opened()).toBe(0);

    await press('b.md');
    await release('b.md');
    await until(() => opened() > 0);
    expect(shown).toHaveLength(2);
});

test('a press that became a drag, was let go, or is on a folder shows nothing', async () => {
    await openFiles(true);
    await press('a.md');
    await drag('a.md');
    await force();

    await press('a.md');
    await release('a.md');
    await force();

    await press('docs/');
    await force();
    await press('a.md', { button: 2 });
    await force();
    await press('a.md', { metaKey: true });
    await force();
    expect(shown).toEqual([]);
});

test('a project on another machine has no force click', async () => {
    await openFiles(false);
    expect(forceClick).toBeNull();
});
