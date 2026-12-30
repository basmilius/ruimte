import { describe, expect, test } from 'bun:test';
import { nodeWork, nodeWorking } from '@/state/agent-work';
import type { StatusOf } from '@/state/sessions';
import { agentInfoOf, chatStateOf, sessionOf } from '../../testing/agent-state';
import { chatInfoOf } from '../../testing/chat-info';
import { taskOf } from '../../testing/task';

describe('which node the working agent is in', () => {
    const terminal: StatusOf = { id: 't1', kind: 'terminal' };
    const thread: StatusOf = { id: 'c1', kind: 'chat' };

    test('a terminal reads the agent of its own session on its own machine', () => {
        const sessions = { 'local:t1': sessionOf(agentInfoOf('running')), 'Xk3p:t1': sessionOf(agentInfoOf('idle')) };
        expect(nodeWorking(terminal, sessions, {}, 'local')).toBe(true);
        expect(nodeWorking(terminal, sessions, {}, 'Xk3p')).toBe(false);
    });

    test('a shell without an agent does not work, nor one waiting on a person', () => {
        expect(nodeWorking(terminal, { 'local:t1': sessionOf() }, {}, 'local')).toBe(false);
        expect(nodeWorking(terminal, { 'local:t1': sessionOf(agentInfoOf('needs-you')) }, {}, 'local')).toBe(false);
    });

    test('a record left behind by a CLI that went down does not work, whatever status it kept', () => {
        expect(nodeWorking(terminal, { 'local:t1': sessionOf(agentInfoOf('running', false), false) }, {}, 'local')).toBe(false);
    });

    test('a chat reads its thread', () => {
        expect(nodeWorking(thread, {}, { 'local:c1': chatStateOf('idle') }, 'local')).toBe(false);
        expect(nodeWorking(thread, {}, { 'local:c1': chatStateOf('running') }, 'local')).toBe(true);
        expect(nodeWorking(thread, {}, { 'local:c1': chatStateOf('needs-you') }, 'local')).toBe(false);
    });

    test('a chat between turns works through its sub-agents, unless it waits on a person', () => {
        expect(nodeWork(thread, {}, { 'local:c1': chatStateOf('running', { delegating: true }) }, 'local')).toBe('turn');
        expect(nodeWork(thread, {}, { 'local:c1': chatStateOf('idle', { delegating: true }) }, 'local')).toBe('delegating');
        expect(nodeWork(thread, {}, { 'local:c1': chatStateOf('needs-you', { delegating: true }) }, 'local')).toBeNull();
        expect(nodeWorking(thread, {}, { 'local:c1': chatStateOf('idle', { delegating: true }) }, 'local')).toBe(true);
    });

    test('a chat between turns works through a command it left running, unless it waits on a person, works or delegates', () => {
        const background = [{ id: 'b1', kind: 'shell' as const, description: 'Dev server', command: 'bun dev', startedAt: 1 }];

        expect(nodeWork(thread, {}, { 'local:c1': { info: chatInfoOf('c1', { status: 'idle', background }) } }, 'local')).toBe('background');
        expect(nodeWork(thread, {}, { 'local:c1': { info: chatInfoOf('c1', { status: 'idle', background, delegating: true }) } }, 'local')).toBe('delegating');
        expect(nodeWork(thread, {}, { 'local:c1': { info: chatInfoOf('c1', { status: 'running', background }) } }, 'local')).toBe('turn');
        expect(nodeWork(thread, {}, { 'local:c1': { info: chatInfoOf('c1', { status: 'needs-you', background }) } }, 'local')).toBeNull();
    });

    test('a chat between turns works through a child agent whose task is open', () => {
        const task = taskOf('k1', { parentId: 'c1', childId: 'c2' });
        const chats = { 'local:c1': chatStateOf('idle') };

        expect(nodeWork(thread, {}, chats, 'local', { k1: task })).toBe('delegating');
        expect(nodeWork(thread, {}, chats, 'local', { k1: { ...task, status: 'done' } })).toBeNull();
        expect(nodeWork(thread, {}, chats, 'local')).toBeNull();
    });

    test('a chat whose child agents all hold still is held, and works again once one of them goes on', () => {
        const limited = taskOf('k1', { parentId: 'c1', childId: 'c2', paused: { kind: 'usage', until: 900 } });
        const other = taskOf('k2', { parentId: 'c1', childId: 'c3' });
        const chats = { 'local:c1': chatStateOf('idle'), 'local:c2': chatStateOf('idle'), 'local:c3': chatStateOf('running') };

        expect(nodeWork(thread, {}, chats, 'local', { k1: limited })).toBe('held');
        expect(nodeWork(thread, {}, chats, 'local', { k1: limited, k2: other })).toBe('delegating');
        expect(nodeWork(thread, {}, { ...chats, 'local:c3': chatStateOf('needs-you') }, 'local', { k1: limited, k2: other })).toBe('held');
    });

    test('its own sub-agents and commands still show while its child agents hold still', () => {
        const tasks = { k1: taskOf('k1', { parentId: 'c1', childId: 'c2', paused: { kind: 'usage' as const } }) };
        const background = [{ id: 'b1', kind: 'shell' as const, description: 'Dev server', command: 'bun dev', startedAt: 1 }];

        expect(nodeWork(thread, {}, { 'local:c1': chatStateOf('idle', { delegating: true }) }, 'local', tasks)).toBe('delegating');
        expect(nodeWork(thread, {}, { 'local:c1': { info: chatInfoOf('c1', { status: 'idle', background }) } }, 'local', tasks)).toBe('background');
    });

    test('a child agent holds still through its own child agents, and not while something of its own runs', () => {
        const tasks = {
            k1: taskOf('k1', { parentId: 'c1', childId: 'c2' }),
            k2: taskOf('k2', { parentId: 'c2', childId: 'c3', paused: { kind: 'usage' as const } })
        };
        const chats = { 'local:c1': chatStateOf('idle'), 'local:c2': chatStateOf('idle') };

        expect(nodeWork(thread, {}, chats, 'local', tasks)).toBe('held');
        expect(nodeWork(thread, {}, { ...chats, 'local:c2': chatStateOf('idle', { delegating: true }) }, 'local', tasks)).toBe('delegating');
        expect(nodeWork(thread, {}, { ...chats, 'local:c3': chatStateOf('running') }, 'local', tasks)).toBe('delegating');
    });

    test('a node that is no agent never works, whatever status it carries', () => {
        expect(nodeWorking({ id: 'b1', kind: 'browser', status: 'running' }, {}, {}, 'local')).toBe(false);
    });
});
