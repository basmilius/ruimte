import { afterEach, describe, expect, test } from 'bun:test';
import type { Referables } from '@adecore/agents-react/chat';
import type { ProjectCanvasView, ProjectNode, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useReferables } from '@/chat/referables';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { mount, type Mounted } from '../../testing/dom';

function makeNode(id: string, kind: ProjectNode['kind'], title: string, extra: Partial<ProjectNode> = {}): ProjectNode {
    return { id, kind, title, x: 0, y: 0, w: 320, h: 240, ...extra } as ProjectNode;
}

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useDocument.setState({ views: [], activeViewId: null, layout: null });
    defaultCanvases.release('board');
});

describe('useReferables', () => {
    test('does not recompute on node or text geometry drags, and updates immediately on live title or text edits', async () => {
        const board: ProjectCanvasView = {
            kind: 'canvas',
            id: 'board',
            name: 'Board',
            nodes: [
                makeNode('chat-1', 'chat', 'Lead'),
                makeNode('note-1', 'note', 'Notes'),
                makeNode('draw-1', 'drawing', 'Sketch', { viewId: 'sketch-view' })
            ],
            texts: [{ id: 'text-1', text: 'Goals\ndetails', x: 10, y: 20, size: 18 }],
            edges: [],
            layouts: []
        };
        const views: ProjectView[] = [board, { kind: 'drawing', id: 'sketch-view', name: 'Sketch' } as unknown as ProjectView];

        useDocument.setState({ views, activeViewId: 'board' });
        const canvas = defaultCanvases.of('board');
        canvas.getState().loadView(board, null);

        let renders = 0;
        let latest: Referables | null = null;

        function Probe() {
            renders += 1;
            latest = useReferables('machine-a', 'chat-1');

            return null;
        }

        page = mount();
        await page.render(<Probe />);

        expect(latest!.items.map((item) => `${item.id}:${item.name}`)).toEqual(['note-1:Notes', 'sketch-view:Sketch', 'text-1:Goals', 'board:Board']);

        const rendersAfterMount = renders;
        const snapshotBeforeDrag = latest;

        // Dragging and resizing a node on the live canvas must trigger zero recomputations.
        await act(async () => {
            canvas.getState().select(['note-1']);
            canvas.getState().moveSelected(40, 60, true);
            canvas.getState().moveSelected(20, 15);
            canvas.getState().resizeNode('note-1', { x: 60, y: 75, w: 500, h: 420 });
            canvas.getState().styleText('text-1', { bold: true });
            canvas.getState().resizeText('text-1', 120, 300);
        });

        expect(renders).toBe(rendersAfterMount);
        expect(latest).toBe(snapshotBeforeDrag);

        // Renaming a node updates referables immediately.
        await act(async () => {
            canvas.getState().renameNode('note-1', 'Architecture');
        });

        expect(renders).toBeGreaterThan(rendersAfterMount);
        expect(latest!.items.find((item) => item.id === 'note-1')?.name).toBe('Architecture');

        // Editing text content updates referables immediately.
        await act(async () => {
            canvas.getState().updateText('text-1', 'Milestones\nmore');
        });

        expect(latest!.items.find((item) => item.id === 'text-1')?.name).toBe('Milestones');
    });
});
