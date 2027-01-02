import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import { ACTION_DOMAINS, VOICE_TOOL_ACTIONS, voiceToolsFor } from '@ruimte/actions';
import type { ProjectDocument, ProjectNode } from '@ruimte/contracts';
import { VOICE_ACTION_CALL } from '@/action-port/perform';
import { defaultCanvases } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useSettings } from '@/state/settings';
import { bypassesQueue, executeVoiceTool } from '@/voice/tools';
import { clientActions } from '../../testing/client-actions';
import { emptyCanvas } from '../../testing/project-fixtures';

const main = emptyCanvas();

const document: ProjectDocument = {
    version: 3,
    rev: 1,
    name: 'Atlas',
    color: '#000',
    views: [main, { kind: 'canvas', id: 'release', name: 'Release', nodes: [], texts: [], edges: [], layouts: [] }]
};

function canvasNode(id: string, title: string, kind: ProjectNode['kind'], x: number): ProjectNode {
    return {
        id,
        title,
        kind,
        x,
        y: 100,
        w: 240,
        h: 160
    };
}

/* A strict tool call carries every field of its tool, null where the action has no use for it. */
function toolArgs(tool: string, fields: Record<string, unknown>): string {
    const definition = voiceToolsFor(ACTION_DOMAINS).find((candidate) => candidate.name === tool)!;
    const nulls = Object.fromEntries(Object.keys(definition.parameters.properties).map((field) => [field, null]));
    return JSON.stringify({ ...nulls, ...fields });
}

function run(tool: string, fields: Record<string, unknown>) {
    return executeVoiceTool(tool, toolArgs(tool, fields));
}

beforeEach(() => {
    useProject.getState().setCurrent(null, 0, null);
    useSettings.setState({ voiceConfirmDestructiveActions: true });
    useDocument.getState().load(document, { activeViewId: 'main', views: {} });
    defaultCanvases.of('main').getState().loadView(main, null);
    defaultCanvases.focus('main');
});

afterEach(() => {
    setSystemTime();
    useSettings.setState({ voiceConfirmDestructiveActions: true });
    useDocument.getState().load(null, null);
    useChats.setState({ byKey: {} });
    useProjectList.setState({ projects: [] });
    useProject.setState({ switching: false });
    defaultCanvases.release('main');
    defaultCanvases.focus(null);
});

describe('Voice domain tools', () => {
    test('every tool action has a client handler Voice may run', () => {
        const handled = clientActions.namesFor(VOICE_ACTION_CALL.actor.kind);
        expect([...VOICE_TOOL_ACTIONS.values()].flat().sort()).toEqual(handled.sort());
    });

    test('refuses an action its tool does not reach', async () => {
        const result = await run('manage_views', { action: 'node.focus', viewId: 'main' });
        expect(result.output).toMatchObject({ ok: false });
        expect(useDocument.getState().activeViewId).toBe('main');
    });

    test('chat.clear asks for confirmation', async () => {
        const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Research', node: {} });
        const result = await run('communicate', { action: 'chat.clear', chatId });
        expect(result.output).toMatchObject({ ok: false, needs_confirmation: true });
        expect(result.clearedChatKey).toBeUndefined();
        const cancelled = await executeVoiceTool('control_action', JSON.stringify({ action: 'cancel', confirmation_token: result.output.confirmation_token }));
        expect(cancelled.output.ok).toBe(false);
    });

    test('an undo the canvas moved on from is refused, and says why', async () => {
        const added = await run('manage_canvas', { action: 'node.create', viewId: 'main', kind: 'note', title: 'Todo' });
        expect(added.output).toMatchObject({ ok: true });
        defaultCanvases.of('main').getState().addNode('terminal', { x: 900, y: 0 }, { title: 'CLI' });

        await expect(added.action!.undo!()).rejects.toThrow('The canvas changed after this action');
        expect(Object.values(defaultCanvases.of('main').getState().nodes)).toHaveLength(2);
    });

    test('reports unsupported terminal history for a resolved agent', async () => {
        defaultCanvases.of('main').getState().select([]);
        const none = await run('inspect_workspace', { action: 'target.resolve', target: 'agent' });
        expect(none.output).toMatchObject({ ok: true, found: [] });
        defaultCanvases.of('main').getState().addNode('terminal', { x: 0, y: 0 }, { title: 'CLI' });
        const resolved = await run('inspect_workspace', { action: 'target.resolve', target: 'agent', names: ['CLI'] });
        const agentId = (resolved.output.found as { id: string }[])[0]?.id;
        const result = await run('inspect_agents', { action: 'agent.activity', agentId, limit: 5 });
        expect(result.output).toMatchObject({ ok: true, supported: false, tools: [] });
    });

    test('git over a project without a folder is refused as having no repository', async () => {
        const result = await run('manage_git', { action: 'git.status' });
        expect(result.output).toMatchObject({ ok: false, code: 'no-folder' });
        expect(result.action).toBeUndefined();
    });

    test('workspace actions refuse while the project is switching', async () => {
        useProject.setState({ switching: true });
        const result = await run('manage_views', { action: 'view.focus', viewId: 'release' });
        expect(result.output.ok).toBe(false);
        expect(useDocument.getState().activeViewId).toBe('main');
    });

    test('focuses a view through manage_views and the shared registry', async () => {
        const result = await run('manage_views', { action: 'view.focus', viewId: 'release' });
        expect(result.output).toMatchObject({ ok: true, message: 'Focused the view “Release”.', viewId: 'release' });
        expect(result.action).toMatchObject({ kind: 'focus', label: 'Focused view', detail: 'Release' });
        expect(useDocument.getState().activeViewId).toBe('release');
    });

    test('reports which nodes are currently inside the viewport', async () => {
        const visible = canvasNode('visible', 'Visible note', 'note', 100);
        const far = canvasNode('far', 'Far note', 'note', 4000);
        defaultCanvases.of('main').setState({
            nodes: { visible, far },
            order: ['visible', 'far'],
            viewport: { w: 1200, h: 800 },
            camera: { x: 0, y: 0, zoom: 1 }
        });
        const result = await run('inspect_workspace', { action: 'workspace.inspect' });
        expect(result.output).toMatchObject({
            ok: true,
            canvas: {
                nodes: [
                    { id: 'visible', visible: true },
                    { id: 'far', visible: false }
                ]
            }
        });
    });

    test('deletes nodes only after a later confirmation tool call', async () => {
        const note = canvasNode('note', 'Disposable note', 'note', 100);
        defaultCanvases.of('main').setState({ nodes: { note }, order: ['note'], selection: ['note'] });
        const requested = await run('manage_canvas', { action: 'node.delete', viewId: 'main', nodeIds: ['note'] });
        expect(requested.output).toMatchObject({ ok: false, needs_confirmation: true });
        expect(defaultCanvases.of('main').getState().nodes.note).toBeDefined();
        const token = String(requested.output.confirmation_token);
        const confirmed = await executeVoiceTool('control_action', JSON.stringify({ action: 'confirm', confirmation_token: token }));
        expect(confirmed.output).toMatchObject({ ok: true, nodeIds: ['note'] });
        expect(confirmed.action).toMatchObject({ kind: 'delete', label: 'Deleted nodes', detail: 'Disposable note' });
        expect(defaultCanvases.of('main').getState().nodes.note).toBeUndefined();
    });

    test('a confirmation cannot survive leaving and returning to the workspace', async () => {
        const requested = await run('manage_views', { action: 'view.delete', viewId: 'release' });
        expect(requested.output.needs_confirmation).toBe(true);
        useProject.setState({ switching: true });
        useProject.setState({ switching: false });
        const confirmed = await executeVoiceTool(
            'control_action',
            JSON.stringify({ action: 'confirm', confirmation_token: requested.output.confirmation_token })
        );
        expect(confirmed.output.ok).toBe(false);
        expect(useDocument.getState().views.some((view) => view.id === 'release')).toBe(true);
    });

    test('deletes nodes immediately when Voice confirmation is disabled', async () => {
        useSettings.setState({ voiceConfirmDestructiveActions: false });
        const note = canvasNode('note', 'Disposable note', 'note', 100);
        defaultCanvases.of('main').setState({ nodes: { note }, order: ['note'], selection: ['note'] });

        const result = await run('manage_canvas', { action: 'node.delete', viewId: 'main', nodeIds: ['note'] });

        expect(result.output).toMatchObject({ ok: true, nodeIds: ['note'] });
        expect(result.action).toMatchObject({ kind: 'delete', label: 'Deleted nodes' });
        expect(defaultCanvases.of('main').getState().nodes.note).toBeUndefined();
    });

    test('an action that only moves something keeps its question when deletions skip theirs', async () => {
        useSettings.setState({ voiceConfirmDestructiveActions: false });
        defaultCanvases.of('main').getState().saveLayout('Wide');

        const saved = await run('manage_layout', { action: 'layout.save', viewId: 'main', name: 'Wide' });

        expect(saved.output).toMatchObject({ ok: false, needs_confirmation: true });
    });

    test('sends a prompt and always follows its completion', async () => {
        const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Chat Test', node: {} });
        // A turn id only comes from a machine, so the send itself answers as one would.
        const send = spyOn(clientActions, 'execute').mockResolvedValue({
            status: 'completed',
            action: 'chat.send',
            output: { chatId, chat: 'Chat Test', queued: false, turnId: 'turn-1' }
        });
        try {
            const result = await run('communicate', { action: 'chat.send', chatId, prompt: 'Give a motivating quote' });
            expect(send).toHaveBeenCalledWith(
                'chat.send',
                {
                    chatId,
                    prompt: 'Give a motivating quote',
                    delivery: null,
                    mentions: null,
                    skills: null,
                    chats: null,
                    quotes: null,
                    listed: null,
                    attachments: null,
                    references: null,
                    referenceNames: null
                },
                VOICE_ACTION_CALL
            );
            expect(result.output).toMatchObject({
                ok: true,
                message: 'Submitted the prompt in “Chat Test”. Ruimte reports when it finishes or waits for the user.'
            });
            expect(result.action).toMatchObject({ kind: 'chat', label: 'Prompted AI Chat', detail: 'Chat Test: Give a motivating quote' });
            expect(result.followUp).toMatchObject({ key: endpointKey(currentEndpointId(), chatId), chat: 'Chat Test', turnId: 'turn-1' });
        } finally {
            send.mockRestore();
        }
    });

    test('follows a terminal agent it starts, and not a plain terminal', async () => {
        const created = (nodeId: string) => ({
            status: 'completed' as const,
            action: 'node.create' as const,
            output: { viewId: 'main', view: 'Main', nodeId, node: 'Claude', kind: 'terminal' as const }
        });
        const create = spyOn(clientActions, 'execute').mockResolvedValueOnce(created('agent')).mockResolvedValueOnce(created('shell'));
        try {
            const agent = await run('manage_canvas', { action: 'node.create', viewId: 'main', kind: 'terminal', provider: 'claude' });
            const shell = await run('manage_canvas', { action: 'node.create', viewId: 'main', kind: 'terminal' });
            expect(agent.watch).toEqual({ key: endpointKey(currentEndpointId(), 'agent'), kind: 'terminal', name: 'Claude', project: 'Untitled project' });
            expect(shell.watch).toBeUndefined();
        } finally {
            create.mockRestore();
        }
    });

    test('reads only a limited recent excerpt from a loaded AI Chat', async () => {
        useDocument
            .getState()
            .load(
                { ...document, views: [...document.views, { kind: 'chat', id: 'chat-test', name: 'Chat Test', node: {} }] },
                { activeViewId: 'main', views: {} }
            );
        const items = [
            { id: '1', kind: 'user' as const, text: 'First question', createdAt: 1, turnId: null },
            { id: '2', kind: 'assistant' as const, text: 'First answer', streaming: false, createdAt: 2, turnId: null },
            { id: '3', kind: 'user' as const, text: 'Latest question', createdAt: 3, turnId: null }
        ];
        const byId = Object.fromEntries(items.map((item) => [item.id, item]));
        useChats.setState({
            byKey: {
                [endpointKey(currentEndpointId(), 'chat-test')]: {
                    info: {} as never,
                    items: byId,
                    structure: byId,
                    order: ['1', '2', '3']
                }
            }
        });
        const result = await run('communicate', { action: 'chat.read', chatId: 'chat-test', limit: 2 });
        expect(result.output).toMatchObject({
            ok: true,
            messages: [
                { role: 'assistant', text: 'First answer' },
                { role: 'user', text: 'Latest question' }
            ],
            truncated: true
        });
    });

    test('an allowed approval waits for words spoken after its question, and an early confirm leaves that question open', async () => {
        const askedAt = 1_800_000_000_000;
        setSystemTime(askedAt);
        const chatId = useDocument.getState().addStandaloneView({ kind: 'chat', name: 'Builder', node: {} });
        const approval = { toolName: 'Bash', subject: 'rm -rf build', description: 'Clean the build', command: 'rm -rf build', canAllowAlways: false };
        const info = { requests: [{ requestId: 'perm-1', itemId: 'approval', kind: 'approval', createdAt: 1, approval }] } as never;
        useChats.setState({ byKey: { [endpointKey(currentEndpointId(), chatId)]: { info, items: {}, structure: {}, order: [] } } });

        const asked = await run('run_sessions', { action: 'chat.approve', chatId, requestId: 'perm-1', decision: 'allow' });
        expect(asked.output).toMatchObject({ ok: false, needs_confirmation: true });
        const yes = JSON.stringify({ action: 'confirm', confirmation_token: asked.output.confirmation_token });
        expect((await executeVoiceTool('control_action', yes)).output).toMatchObject({ code: 'not-spoken' });
        expect((await executeVoiceTool('control_action', yes, askedAt - 5_000)).output).toMatchObject({ code: 'not-spoken' });

        // No machine is connected here, so an answer that gets past the guard fails on the way out.
        const answered = await executeVoiceTool('control_action', yes, askedAt + 5_000);
        expect(answered.output.code).not.toBe('not-spoken');
        expect(answered.output.code).not.toBe('stale-confirmation');
    });

    test('only a cancel runs beside the queue, since it is for the run the queue waits on', () => {
        expect(bypassesQueue('manage_git', JSON.stringify({ action: 'operation.cancel', operationId: null }))).toBe(true);
        expect(bypassesQueue('manage_git', JSON.stringify({ action: 'git.push', repository: null }))).toBe(false);
        expect(bypassesQueue('manage_views', JSON.stringify({ action: 'operation.cancel' }))).toBe(false);
        expect(bypassesQueue('manage_git', 'not json')).toBe(false);
    });
});
