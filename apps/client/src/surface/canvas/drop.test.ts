import { describe, expect, test } from 'bun:test';
import { MENTION_DRAG_TYPE } from '@adecore/agents-react/chat';
import {
    carriesPaths,
    catchesStrayDrag,
    dropEffectFor,
    draggedPaths,
    dropPoints,
    droppedPaths,
    finderRefusal,
    PATHS_DRAG_TYPE,
    writePathsDrag,
    type DragPayload
} from '@/surface/canvas/drop';

function drag(values: Record<string, string>): DragPayload {
    return {
        types: Object.keys(values),
        getData: (type) => values[type] ?? ''
    };
}

describe('carriesPaths', () => {
    test('takes either type a drag inside the app writes and leaves every other drag alone, a file out of Finder among them', () => {
        expect(carriesPaths([PATHS_DRAG_TYPE])).toBe(true);
        expect(carriesPaths([MENTION_DRAG_TYPE])).toBe(true);
        expect(carriesPaths(['Files'])).toBe(false);
        expect(carriesPaths(['text/plain'])).toBe(false);
    });
});

/* A drag as the files tree or a tab writes it. */
function written(paths: readonly string[]): DragPayload {
    const values: Record<string, string> = {};
    writePathsDrag({ setData: (type, value) => void (values[type] = value) }, paths);
    return drag(values);
}

describe('droppedPaths', () => {
    test('reads a selection of several, with and without spaces, in the order the source wrote them', () => {
        expect(droppedPaths(written(['src/main.ts', 'docs/read me.md', 'a.txt']))).toEqual(['src/main.ts', 'docs/read me.md', 'a.txt']);
    });

    test('leaves a directory out, on either kind of machine', () => {
        expect(droppedPaths(written(['src/', 'my docs/', 'src/main.ts', 'docs\\']))).toEqual(['src/main.ts']);
    });

    test('still reads the space separated list of an older window, stray spaces and all', () => {
        expect(droppedPaths(drag({ [PATHS_DRAG_TYPE]: '  src/main.ts docs/   a.txt ' }))).toEqual(['src/main.ts', 'a.txt']);
    });

    test('falls back to the mention type, which has no slashes left to judge', () => {
        expect(droppedPaths(drag({ [MENTION_DRAG_TYPE]: 'src/main.ts a.txt' }))).toEqual(['src/main.ts', 'a.txt']);
    });

    test('answers nothing for a drag that carries something else', () => {
        expect(droppedPaths(drag({ 'text/plain': 'src/main.ts' }))).toEqual([]);
    });
});

describe('draggedPaths', () => {
    test('keeps directories with their slash, for a target that takes a bundle, and paths with spaces whole', () => {
        expect(draggedPaths(written(['Build/My App.app/', 'shots/screen one.png']))).toEqual(['Build/My App.app/', 'shots/screen one.png']);
    });
});

describe('finderRefusal', () => {
    test('takes the drag only in a shell that can name a path, on the machine the project runs on', () => {
        expect(finderRefusal(true, 'loopback')).toBeNull();
        expect(finderRefusal(false, 'loopback')).toBe('no-bridge');
        expect(finderRefusal(true, 'lan')).toBe('other-machine');
        expect(finderRefusal(true, null)).toBe('other-machine');
    });
});

describe('dropEffectFor', () => {
    test('copies whenever the source allows it and gives way to a source that only allows a move, which is what the files tree says', () => {
        expect(dropEffectFor('copyMove')).toBe('copy');
        expect(dropEffectFor('move')).toBe('move');
        expect(dropEffectFor('linkMove')).toBe('move');
    });
});

describe('dropPoints', () => {
    test('puts the first on the point and the rest beside it', () => {
        expect(dropPoints({ x: 100, y: 40 }, 3, 560)).toEqual([
            { x: 100, y: 40 },
            { x: 660, y: 40 },
            { x: 1220, y: 40 }
        ]);
    });
});

describe('catchesStrayDrag', () => {
    test('takes a link or a file nobody claimed, leaves a claimed drag alone and lets a text field take text but not a file', () => {
        expect(catchesStrayDrag(false, false, ['text/uri-list', 'text/plain'])).toBe(true);
        expect(catchesStrayDrag(true, false, ['text/uri-list'])).toBe(false);
        expect(catchesStrayDrag(false, true, ['text/uri-list', 'text/plain'])).toBe(false);
        expect(catchesStrayDrag(false, true, ['Files'])).toBe(true);
    });
});
