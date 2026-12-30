import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { textDrafts } from '@/state/text-drafts';
import { turnOver } from '../../testing/settle';
import { closeWithoutSaving, dismissClose, holdUnkeptText, retryClose, useUnsavedClose, type PendingClose } from './unsaved-close';

const saves = spyOn(textDrafts, 'save');
const discards = spyOn(textDrafts, 'discard');

afterAll(() => {
    saves.mockRestore();
    discards.mockRestore();
});

afterEach(() => {
    saves.mockReset();
    discards.mockReset();
    useUnsavedClose.setState({ pending: null });
});

test('retry keeps only the files that still fail, without closing or discarding drafts', async () => {
    let closed = false;
    const pending: PendingClose = {
        endpointId: 'machine',
        paths: ['/a.ts', '/b.ts'],
        run: () => {
            closed = true;
        }
    };
    useUnsavedClose.setState({ pending });
    saves.mockImplementation(async (_endpoint, path) => path !== '/b.ts');
    await retryClose(pending);
    expect(useUnsavedClose.getState().pending?.paths).toEqual(['/b.ts']);
    expect(closed).toBe(false);
    expect(discards).not.toHaveBeenCalled();
    saves.mockResolvedValue(true);
    await retryClose(useUnsavedClose.getState().pending!);
    expect(closed).toBe(true);
    expect(useUnsavedClose.getState().pending).toBeNull();
});

test('a dismissed close cannot finish when an old save reply arrives', async () => {
    let resolve!: (saved: boolean) => void;
    let closed = false;
    const pending: PendingClose = {
        endpointId: 'machine',
        paths: ['/a.ts'],
        run: () => {
            closed = true;
        }
    };
    useUnsavedClose.setState({ pending });
    saves.mockImplementation(
        () =>
            new Promise<boolean>((yes) => {
                resolve = yes;
            })
    );
    const retry = retryClose(pending);
    useUnsavedClose.setState({ pending: null });
    resolve(true);
    await retry;
    expect(closed).toBe(false);
});

test('discard is explicit and limited to the failed files on their own machine', () => {
    let closed = false;
    discards.mockImplementation(() => undefined);
    closeWithoutSaving({
        endpointId: 'machine',
        paths: ['/a.ts', '/b.ts'],
        run: () => {
            closed = true;
        }
    });
    expect(discards.mock.calls).toEqual([
        ['machine', '/a.ts'],
        ['machine', '/b.ts']
    ]);
    expect(closed).toBe(true);
});

describe('a window that is about to go', () => {
    const unkept = spyOn(textDrafts, 'unkept');

    afterAll(() => unkept.mockRestore());

    /* Whether the window was held, and how often it was closed afterwards. */
    function leaveWindow(): { held: number; closed: number } {
        const seen = { held: 0, closed: 0 };
        holdUnkeptText({ preventDefault: () => (seen.held += 1) }, () => (seen.closed += 1));

        return seen;
    }

    test('goes at once when every text is kept', () => {
        unkept.mockReturnValue([]);
        expect(leaveWindow()).toEqual({ held: 0, closed: 0 });
    });

    test('stays for text that is kept nowhere, until the person lets go of it', async () => {
        unkept.mockReturnValue([{ endpointId: 'machine', paths: ['/a.ts'] }]);
        const unsaved = spyOn(textDrafts, 'isUnsaved').mockReturnValue(true);
        saves.mockResolvedValue(false);
        discards.mockImplementation(() => undefined);

        try {
            const kept = leaveWindow();
            await turnOver();
            expect(useUnsavedClose.getState().pending?.paths).toEqual(['/a.ts']);
            // An edit nobody typed waits for a person, so nothing is written as if they had saved it.
            expect(saves.mock.calls).toEqual([['machine', '/a.ts', 'afterDelay']]);
            dismissClose();
            await turnOver();
            expect(kept).toEqual({ held: 1, closed: 0 });

            const left = leaveWindow();
            await turnOver();
            closeWithoutSaving(useUnsavedClose.getState().pending!);
            await turnOver();
            expect(discards).toHaveBeenCalledWith('machine', '/a.ts');
            expect(left).toEqual({ held: 1, closed: 1 });
        } finally {
            unsaved.mockRestore();
        }
    });
});
