import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { CapturePageButton } from '@/capture/CapturePageButton';
import { startCaptureControls } from '@/capture/controls';
import { useCapturePicker } from '@/capture/picker-state';
import { provideCaptureServices } from '@/capture/ports';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import { openContextMenu } from '../../testing/canvas-page';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, installDesktop, menuItem, removeDesktop } from '../../testing/dom-helpers';
import { fakeCapture, fakeCaptureShell, type FakeCapture, type FakeCaptureShell } from '../../testing/fake-capture';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const NOTE: ProjectNode = { id: 'note-1', kind: 'note', title: 'Plan', x: 0, y: 0, w: 400, h: 300, body: 'Ship it' } as ProjectNode;
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [NOTE], texts: [], edges: [], layouts: [] };
const NOTE_AIM = { kind: 'node', viewId: 'main', nodeId: 'note-1' } as const;
const NOW = new Date('2026-12-17T14:03:22Z');

/* Read when pressed: the shell's platform decides it, and the test installs the shell first. */
function mod(): { metaKey: true } | { ctrlKey: true } {
    return isApplePlatform() ? { metaKey: true } : { ctrlKey: true };
}

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let capture: FakeCapture;
let shell: FakeCaptureShell;

async function open(beside?: React.ReactNode): Promise<void> {
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: 'main', views: {} });
    page = mount();
    await page.renderApp(beside);
    await until(() => page.host.querySelector('[data-node-id="note-1"]') !== null);
}

function railButton(label: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
}

function picker(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-capture-picker]');
}

function mark(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-capture-mark]');
}

async function pointAt(x: number, y: number): Promise<void> {
    await act(async () => {
        picker()!.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
    });
}

async function openPicker(): Promise<void> {
    await clickOn(railButton('Screenshot or recording'));
    await until(() => picker() !== null);
}

let stopControls: () => void;

beforeEach(() => {
    setSystemTime(NOW);
    useSettings.getState().update({ captureOpensOn: 'last', captureLastKind: 'video' });
    machine = new FakeMachine();
    capture = fakeCapture();
    capture.rects.set('node:main:note-1', new DOMRect(100, 120, 400, 300));
    capture.rects.set('view:main', new DOMRect(48, 40, 1180, 760));
    shell = fakeCaptureShell();
    installDesktop(shell.bridge);
    provideCaptureServices(capture.services);
    stopControls = startCaptureControls();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    stopControls();
    provideCaptureServices(null);
    removeDesktop();
    useCapturePicker.getState().close();
    useToasts.setState({ toasts: [] });
    useSettings.getState().update({ captureFps: 60, captureCopyAfter: true });
    setSystemTime();
});

describe('the capture button in the rail', () => {
    test('is not there without a shell that can capture, nor before the recorder and sources are wired', async () => {
        provideCaptureServices(null);
        await open();
        expect(railButton('Screenshot or recording')).toBeNull();

        await act(async () => provideCaptureServices(capture.services));
        await until(() => railButton('Screenshot or recording') !== null);
    });

    test('opens the picker, which marks what lies under the mouse and leaves on Escape', async () => {
        await open();
        await openPicker();
        expect(mark()!.style.width).toBe('1280px');
        expect(everything()).toContain('This window');

        capture.under = () => NOTE_AIM;
        await pointAt(150, 200);
        await until(() => mark()!.style.left === '100px');
        expect(mark()!.style.top).toBe('120px');
        expect(mark()!.style.width).toBe('400px');
        expect(everything()).toContain('Node note-1');
        // A note is cut from the window, so what lies over it shows; the picker says so.
        expect(everything()).toContain('Whatever lies over this node, such as another node or a menu, shows too.');

        capture.under = () => ({ kind: 'view', viewId: 'main' });
        await pointAt(900, 700);
        await until(() => mark()!.style.left === '48px');
        expect(everything()).not.toContain('Whatever lies over this node');

        await pressKey(picker()!, 'Escape');
        await until(() => picker() === null);
        expect(capture.recorder.starts).toEqual([]);
    });

    test('Enter starts a recording of what is pointed at with the chosen settings, and a red dot keeps the time until it stops', async () => {
        useSettings.getState().update({ captureFps: 30 });
        await open();
        await openPicker();
        capture.under = () => NOTE_AIM;
        await pointAt(150, 200);
        await until(() => mark()!.style.left === '100px');
        await pressKey(picker()!, 'Enter');
        await until(() => capture.recorder.starts.length === 1);
        expect(picker()).toBeNull();
        expect(capture.recorder.starts[0]!.aim).toEqual(NOTE_AIM);
        expect(capture.recorder.starts[0]!.label).toBe('Node note-1');
        expect(capture.recorder.starts[0]!.settings).toEqual({ fps: 30, pointer: true, scale: 'screen', copyAfter: true });

        await until(() => railButton('Starting recording') !== null);

        await act(async () => capture.recorder.begin(NOW.getTime() - 65_000));
        const dot = (): HTMLElement | null => document.querySelector<HTMLElement>('button[aria-label^="Recording Node note-1"]');
        await until(() => dot() !== null);
        expect(dot()!.textContent).toContain('1:05');
        expect(shell.controls.at(-1)).toEqual({ startedAt: NOW.getTime() - 65_000, label: 'Node note-1' });

        await clickOn(dot());
        await until(() => everything().includes('Recording copied'));
        expect(shell.controls.at(-1)).toBeNull();
        expect(railButton('Screenshot or recording')).not.toBeNull();

        // A recorder that reports the same file again after its stop answered says nothing twice.
        await act(async () => capture.recorder.endOnItsOwn({ path: '/Users/person/Downloads/Main 2026-12-17 at 14.03.22.mp4', copied: true }, null));
        expect(useToasts.getState().toasts.filter((toast) => toast.title === 'Recording copied')).toHaveLength(1);

        await clickOn(buttonWithText('Show in Finder'));
        await until(() => shell.revealed.length === 1);
        expect(shell.revealed).toEqual(['/Users/person/Downloads/Main 2026-12-17 at 14.03.22.mp4']);
    });

    test('a recording of the whole window shows a plain stop in the rail, and the floating stop of the shell ends it too', async () => {
        await open();
        await openPicker();
        await clickOn(buttonWithText('Start recording'));
        await until(() => capture.recorder.starts.length === 1);
        expect(capture.recorder.starts[0]!.aim).toEqual({ kind: 'window' });

        await act(async () => capture.recorder.begin(NOW.getTime()));
        await until(() => railButton('Stop recording') !== null);
        expect(document.querySelector('button[aria-label^="Recording "]')).toBeNull();

        capture.recorder.nextSave = { path: '/Users/person/Downloads/Ruimte.mp4', copied: false };
        await act(async () => shell.stop());
        // Not on the clipboard, so it only says where it went.
        await until(() => everything().includes('Recording saved'));
        expect(everything()).not.toContain('Recording copied');
    });

    test('says so when Save as or Show in Finder does not work', async () => {
        capture.services.output.saveAs = async () => {
            throw new Error('capture-not-held');
        };

        shell.bridge.captureFiles!.reveal = async () => false;
        await open();
        await act(async () => capture.recorder.endOnItsOwn({ path: '/Users/person/Downloads/Clip.mp4', copied: false }, null));
        await until(() => everything().includes('Recording saved'));

        await clickOn(buttonWithText('Save as…'));
        await until(() => everything().includes('Could not save a copy'));
        expect(everything()).toContain('Save as only works for the last screenshot or recording.');

        await act(async () => capture.recorder.endOnItsOwn({ path: '/Users/person/Downloads/Other.mp4', copied: false }, null));
        await clickOn(buttonWithText('Show in Finder'));
        await until(() => everything().includes('Could not show the file'));
        expect(everything()).toContain('The file is no longer where Ruimte saved it.');
    });

    test('a recording that could not be written is kept, and Try again saves it once more', async () => {
        await open();
        await openPicker();
        await clickOn(buttonWithText('Start recording'));
        await until(() => capture.recorder.starts.length === 1);
        await act(async () => capture.recorder.begin(NOW.getTime()));
        capture.recorder.nextSave = null;
        await until(() => railButton('Stop recording') !== null);
        await clickOn(railButton('Stop recording'));
        await until(() => everything().includes('Recording not saved'));
        expect(everything()).toContain('Ruimte could not write the file.');
        // Said once, by the stop, not again by the controls that saw it go unsaved.
        expect(useToasts.getState().toasts.filter((toast) => toast.title === 'Recording not saved')).toHaveLength(1);

        capture.recorder.nextSave = { path: '/Users/person/Downloads/Ruimte.mp4', copied: true };
        await clickOn(buttonWithText('Try again'));
        await until(() => everything().includes('Recording copied'));
        expect(capture.recorder.retries).toBe(1);
    });

    test('an unsaved recording stays within reach once its notice is dismissed, and its notice goes with it', async () => {
        await open();
        await openPicker();
        await clickOn(buttonWithText('Start recording'));
        await until(() => capture.recorder.starts.length === 1);
        await act(async () => capture.recorder.begin(NOW.getTime()));
        capture.recorder.nextSave = null;
        await until(() => railButton('Stop recording') !== null);
        await clickOn(railButton('Stop recording'));
        await until(() => everything().includes('Recording not saved'));
        await act(async () => useToasts.setState({ toasts: [] }));

        await clickOn(railButton('Recording not saved'));
        await until(() => buttonWithText('Try again') !== null);
        await clickOn(railButton('Recording not saved'));
        expect(useToasts.getState().toasts.filter((toast) => toast.title === 'Recording not saved')).toHaveLength(1);

        // Nothing left to act on a recording that starts later.
        await act(async () => capture.recorder.discard());
        expect(useToasts.getState().toasts).toEqual([]);
    });

    test('a quit has the window save its recording, and the shell hears when it is free', async () => {
        await open();
        await openPicker();
        await clickOn(buttonWithText('Start recording'));
        await until(() => capture.recorder.starts.length === 1);
        await act(async () => capture.recorder.begin(NOW.getTime()));
        expect(shell.holds.at(-1)).toBe('recording');

        await act(async () => shell.answerHold('save'));
        await until(() => everything().includes('Recording copied'));
        expect(shell.holds.at(-1)).toBeNull();
    });

    test('a recording that ended on its own says why, with the file to show', async () => {
        await open();
        await openPicker();
        await clickOn(buttonWithText('Start recording'));
        await until(() => capture.recorder.starts.length === 1);
        await act(async () => capture.recorder.begin(NOW.getTime()));
        await act(async () => capture.recorder.endOnItsOwn({ path: '/Users/person/Downloads/Plan.mp4', copied: true }, 'source-gone'));
        await until(() => everything().includes('Recording stopped: what it recorded was closed'));
        expect(buttonWithText('Show in Finder')).not.toBeNull();
    });

    test('a recording lost on its own says why and offers no file', async () => {
        await open();
        await openPicker();
        await clickOn(buttonWithText('Start recording'));
        await until(() => capture.recorder.starts.length === 1);
        await act(async () => capture.recorder.begin(NOW.getTime()));
        await act(async () => capture.recorder.endOnItsOwn(null, 'encoder-failed'));
        await until(() => everything().includes('Recording lost'));
        expect(everything()).toContain('This computer could not make the video.');
        expect(buttonWithText('Show in Finder')).toBeNull();
    });

    test('a close the recording held says so, and Stop and close or Discard and close let the window go', async () => {
        const close = spyOn(window, 'close').mockImplementation(() => undefined);

        try {
            await open();
            await openPicker();
            await clickOn(buttonWithText('Start recording'));
            await until(() => capture.recorder.starts.length === 1);
            await act(async () => capture.recorder.begin(NOW.getTime()));
            await act(async () => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
            await until(() => everything().includes('A recording is still running'));
            // A second try at closing does not stack another notice.
            await act(async () => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
            expect(useToasts.getState().toasts.filter((toast) => toast.title === 'A recording is still running')).toHaveLength(1);

            await clickOn(buttonWithText('Stop and close'));
            await until(() => close.mock.calls.length === 1);
            expect(everything()).toContain('Recording copied');

            await act(async () => useToasts.setState({ toasts: [] }));

            await act(async () =>
                capture.recorder.start(NOTE_AIM, 'Plan', async () => Promise.reject(new Error('unused')), capture.recorder.starts[0]!.settings)
            );

            await act(async () => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
            await until(() => buttonWithText('Discard and close') !== null);
            await clickOn(buttonWithText('Discard and close'));
            await until(() => close.mock.calls.length === 2);
            expect(capture.recorder.discarded).toBe(1);
        } finally {
            close.mockRestore();
        }
    });

    test('a start the recorder refuses says why', async () => {
        capture.recorder.startError = new Error('This computer has no H.264 encoder for 3840 by 2160.');
        await open();
        await openPicker();
        await clickOn(buttonWithText('Start recording'));
        await until(() => everything().includes('Could not start the recording'));
        expect(everything()).toContain('This computer has no H.264 encoder for 3840 by 2160.');
    });
});

describe('a screenshot', () => {
    test('is taken of what is pointed at once the picker is gone, and is copied only when the setting says so', async () => {
        await open();
        await openPicker();
        await clickOn(document.querySelector('[role="radio"][aria-checked="false"], button[aria-pressed="false"]') ?? buttonWithText('Screenshot'));
        await until(() => buttonWithText('Take screenshot') !== null);
        capture.under = () => NOTE_AIM;
        await pointAt(150, 200);
        await until(() => mark()!.style.left === '100px');
        await act(async () => picker()!.click());
        await until(() => capture.screenshots.length === 1);
        expect(capture.screenshots[0]).toEqual({ aim: NOTE_AIM, label: 'Node note-1', copy: true });

        await until(() => everything().includes('Screenshot copied'));

        await act(async () => useSettings.getState().update({ captureCopyAfter: false }));
        await clickOn(railButton('Screenshot or recording'));
        await until(() => buttonWithText('Take screenshot') !== null);
        await pressKey(picker()!, 'Enter');
        await until(() => capture.screenshots.length === 2);
        expect(capture.screenshots[1]!.copy).toBe(false);

        await until(() => everything().includes('Screenshot saved'));
    });

    test('the rail opens the picker on the last kind chosen, or always on the one a person set', async () => {
        await open();
        await openPicker();
        expect(buttonWithText('Start recording')).not.toBeNull();
        await act(async () => useCapturePicker.getState().setKind('screenshot'));
        await pressKey(picker()!, 'Enter');
        await until(() => capture.screenshots.length === 1);

        await openPicker();
        expect(buttonWithText('Take screenshot')).not.toBeNull();
        await pressKey(picker()!, 'Escape');
        await until(() => picker() === null);

        await act(async () => useSettings.getState().update({ captureOpensOn: 'video' }));
        await openPicker();
        expect(buttonWithText('Start recording')).not.toBeNull();
    });

    test('a window macOS did not draw says to bring it to the front', async () => {
        capture.services.sources.screenshotOf = async () => {
            throw new Error("Error invoking remote method 'capture:window': UnknownVizError");
        };

        await open();
        await openPicker();
        await act(async () => useCapturePicker.getState().setKind('screenshot'));
        await until(() => buttonWithText('Take screenshot') !== null);
        await pressKey(picker()!, 'Enter');
        await until(() => everything().includes('Could not take the screenshot'));
        expect(everything()).toContain('The window was not drawn. Bring it to the front and try again.');
        expect(everything()).not.toContain('UnknownVizError');
    });

    test('a shell that only takes screenshots of pages offers no recording', async () => {
        removeDesktop();
        installDesktop({ platform: 'linux', capturePage: async () => new Uint8Array([1]) });
        await open();
        await openPicker();
        expect(buttonWithText('Take screenshot')).not.toBeNull();
        expect(buttonWithText('Start recording')).toBeNull();
        expect(everything()).toContain('Recording needs a newer version of the desktop app.');
    });
});

describe('a shortcut', () => {
    test("a node's menu opens the picker with the node already chosen, and says a zoomed out node records softer", async () => {
        // Drawn at half its size.
        capture.rects.set('node:main:note-1', new DOMRect(100, 120, 200, 150));
        await open();
        await openContextMenu(page.host.querySelector('[data-node-id="note-1"]')!);
        await clickOn(menuItem('Record…'));
        await until(() => picker() !== null);
        expect(mark()!.style.width).toBe('200px');
        expect(everything()).toContain('This node is drawn smaller than its own size');

        // The chosen node stays chosen while the mouse moves, until a person points elsewhere.
        capture.under = () => ({ kind: 'window' });
        await pointAt(900, 700);
        expect(mark()!.style.width).toBe('200px');

        await clickOn(buttonWithText('Point at something else'));
        await pointAt(900, 700);
        await until(() => mark()!.style.width === '1280px');
        expect(everything()).not.toContain('This node is drawn smaller than its own size');
    });

    test("a page's bar opens the picker on its node", async () => {
        await open(<CapturePageButton id="note-1" disabled={false} />);
        await clickOn(railButton('Screenshot or recording of this page'));
        await until(() => picker() !== null);
        expect(useCapturePicker.getState().preset).toEqual(NOTE_AIM);
    });

    test('the capture key opens on the kind last chosen, also after a cancel, and the screenshot key leaves that kind alone', async () => {
        const press = async (key: string): Promise<void> => {
            await pressKey(document.body, key, { ...mod(), shiftKey: true });
            await until(() => picker() !== null);
        };

        const cancel = async (): Promise<void> => {
            await pressKey(picker()!, 'Escape');
            await until(() => picker() === null);
        };

        await open();
        await press('S');
        expect(buttonWithText('Take screenshot')).not.toBeNull();
        await pressKey(picker()!, 'Enter');
        await until(() => capture.screenshots.length === 1);

        await press('R');
        expect(buttonWithText('Start recording')).not.toBeNull();
        await clickOn(buttonWithText('Screenshot'));
        await until(() => buttonWithText('Take screenshot') !== null);
        await cancel();

        await press('R');
        expect(buttonWithText('Take screenshot')).not.toBeNull();
        await cancel();

        await openPicker();
        expect(buttonWithText('Take screenshot')).not.toBeNull();
    });

    test('Record from the keyboard opens the picker, and stops a running recording', async () => {
        await open();
        await pressKey(document.body, 'R', { ...mod(), shiftKey: true });
        await until(() => picker() !== null);
        expect(useCapturePicker.getState().kind).toBe('video');

        await pressKey(picker()!, 'Enter');
        await until(() => capture.recorder.starts.length === 1);
        await act(async () => capture.recorder.begin(NOW.getTime()));
        await until(() => railButton('Stop recording') !== null);
        await pressKey(document.body, 'R', { ...mod(), shiftKey: true });
        await until(() => everything().includes('Recording copied'));
        expect(picker()).toBeNull();
    });
});
