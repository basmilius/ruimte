import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { act } from 'react';
import { useCanvasPrompts } from '@/canvas/use-canvas-prompts';
import { defaultCanvases, focusedCanvas } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useSessions } from '@/state/sessions';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, type Mounted } from '../../testing/dom';

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useChats.setState({ byKey: {}, statusByKey: {}, activityByKey: {} });
    useSessions.setState({ byKey: {}, restarts: {} });
    defaultCanvases.keep([]);
});

describe('useCanvasPrompts', () => {
    test('skips reconcile on geometry drags, selection, and hover, and reconciles when prompt node metadata changes', async () => {
        const endpointId = currentEndpointId();
        const key = endpointKey(endpointId, 'c1');
        const view: ProjectCanvasView = {
            kind: 'canvas',
            id: 'main',
            name: 'Main',
            nodes: [
                { id: 'c1', kind: 'chat', title: 'Alpha', x: 0, y: 0, w: 400, h: 300 },
                { id: 'n1', kind: 'note', title: 'Note', x: 500, y: 0, w: 200, h: 150 }
            ],
            texts: [],
            edges: [],
            layouts: []
        };
        const editor = focusedCanvas();
        editor.getState().loadView(view, null);
        useChats.getState().reset(key, chatInfoOf('c1', { status: 'needs-you' }), [
            {
                id: 'req-1',
                kind: 'approval',
                createdAt: 10,
                turnId: null,
                requestId: 'req-1',
                toolUseId: null,
                toolName: 'Bash',
                input: {},
                description: null,
                canAllowAlways: false,
                decision: 'pending'
            }
        ]);

        function Probe() {
            const { prompts } = useCanvasPrompts();

            return <p>{prompts.map((entry) => `${entry.id}:${entry.title}`).join(',')}</p>;
        }

        page = mount();
        await page.render(<Probe />);

        expect(page.host.textContent).toBe('agent-chat:c1:req-1:Alpha');

        const sessionsRead = spyOn(useSessions, 'getState');

        try {
            await act(async () => {
                editor.setState({ selection: ['c1'], hoverGroupId: 'g1' });
            });
            expect(sessionsRead).not.toHaveBeenCalled();

            await act(async () => {
                const chat = editor.getState().nodes.c1!;
                editor.setState({ nodes: { ...editor.getState().nodes, c1: { ...chat, x: 120, y: 90, w: 500, h: 360 } } });
            });
            expect(sessionsRead).not.toHaveBeenCalled();

            await act(async () => {
                const note = editor.getState().nodes.n1!;
                editor.setState({ nodes: { ...editor.getState().nodes, n1: { ...note, title: 'Updated note' } } });
            });
            expect(sessionsRead).not.toHaveBeenCalled();

            await act(async () => {
                editor.getState().renameNode('c1', 'Beta');
            });
            expect(sessionsRead).toHaveBeenCalled();
            expect(page.host.textContent).toBe('agent-chat:c1:req-1:Beta');
        } finally {
            sessionsRead.mockRestore();
        }
    });
});
