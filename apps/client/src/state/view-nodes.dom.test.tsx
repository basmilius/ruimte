import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { act, Profiler } from 'react';
import { shallow } from 'zustand/shallow';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useProjectNodes, useViewNodes } from '@/state/view-nodes';
import { mount, type Mounted } from '../../testing/dom';

const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [{ id: 'chat', kind: 'chat', title: 'Plan', x: 0, y: 0, w: 400, h: 300 }],
    texts: [],
    edges: [],
    layouts: []
};

let page: Mounted;

function Titles() {
    const nodes = useViewNodes((views, nodesOf) => views.flatMap(nodesOf), shallow);
    return <p>{nodes.map((node) => node.title).join(',')}</p>;
}

beforeEach(async () => {
    useDocument.getState().load({ version: 3, rev: 1, name: 'p', color: '#000', views: [MAIN] }, null);
    page = mount();
    await page.render(<Titles />);
});

afterEach(async () => {
    await page.unmount();
    defaultCanvases.keep([]);
});

describe('useViewNodes', () => {
    test('draws the editor of a canvas on screen, and the document again once the canvas leaves the screen', async () => {
        expect(page.host.textContent).toBe('Plan');
        const editor = defaultCanvases.of('main');
        await act(async () => editor.getState().loadView(MAIN, null));
        await act(async () => editor.getState().renameNode('chat', 'Ship'));
        expect(page.host.textContent).toBe('Ship');
        await act(async () => defaultCanvases.release('main'));
        expect(page.host.textContent).toBe('Plan');
    });
});

describe('useProjectNodes', () => {
    test('ignores geometry moves and resizes while updating on ref field changes', async () => {
        let renders = 0;

        function Refs() {
            const nodes = useProjectNodes();

            return <p>{nodes.map((node) => `${node.id}:${node.title}:${node.machine ?? ''}`).join(',')}</p>;
        }

        const editor = defaultCanvases.of('main');
        editor.getState().loadView(MAIN, null);
        await page.render(
            <Profiler
                id="project-nodes"
                onRender={() => {
                    renders += 1;
                }}
            >
                <Refs />
            </Profiler>
        );

        const afterMount = renders;

        expect(page.host.textContent).toBe('chat:Plan:');

        await act(async () => {
            const current = editor.getState().nodes.chat!;
            editor.setState({ nodes: { ...editor.getState().nodes, chat: { ...current, x: 180, y: 240, w: 620, h: 480 } } });
        });

        expect(renders).toBe(afterMount);

        await act(async () => editor.getState().renameNode('chat', 'Ship'));

        expect(renders).toBe(afterMount + 1);
        expect(page.host.textContent).toBe('chat:Ship:');

        await act(async () => {
            const current = editor.getState().nodes.chat!;
            editor.setState({ nodes: { ...editor.getState().nodes, chat: { ...current, machine: 'remote-1' } } });
        });

        expect(renders).toBe(afterMount + 2);
        expect(page.host.textContent).toBe('chat:Ship:remote-1');
    });
});
