import { afterEach, describe, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import { FakeEditorEngine } from '@adecore/editor/fake';
import type { ProvenanceReadResult } from '@ruimte/contracts';
import { FakeLanguageTransport } from '@/language/fake-daemon';
import { endpointKey } from '@/state/keys';
import { useTextDrafts } from '@/state/text-drafts';
import { settleAll } from '../../testing/settle';
import { mountAgentChanges } from './agent-changes-wiring';

const TEXT = 'one\ntwo\nthree\n';
const FILE = { endpointId: 'm1', projectId: 'p1', path: '/work/app/score.ts' };
const KEY = endpointKey(FILE.endpointId, FILE.path);
const APP = { offer: () => undefined, focusChat: () => undefined, chatExists: () => true, language: () => 'typescript', folder: () => '/work/app' };

let unmounts: Array<() => void> = [];

function result(mtime: number, start: number, end: number): ProvenanceReadResult {
    return {
        mtime,
        lines: 3,
        runs: [{ id: 'r1', chatId: 'chat-a', turnId: 'turn-1', provider: 'claude', at: 1, promptExcerpt: '', start, end, review: 'pending', via: 'tool' }]
    };
}

function mount(answer: ProvenanceReadResult) {
    const transport = new FakeLanguageTransport();
    transport.answers.set('provenance.read', () => answer);
    const editor = new FakeEditorEngine().mount({} as HTMLElement, { text: TEXT, theme: 'light' });
    useTextDrafts.setState({ rows: { [KEY]: { disk: TEXT, mtime: 1, text: TEXT, saving: false, problem: null } } });
    const mounted = mountAgentChanges(editor, transport, FILE, () => [{ kind: 'claude', name: 'Claude Code' } as never], APP);
    unmounts.push(mounted.unmount);
    mounted.changes.configure({ mode: 'gutter', attribution: true });
    return { transport, editor, mounted };
}

afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
    useTextDrafts.setState({ rows: {} });
});

describe('the daemon and the editor', () => {
    test('opening the file asks for its runs and draws them, a change of this file asks again and a change of another file does not', async () => {
        const { transport, editor } = mount(result(1, 2, 3));
        await settleAll();
        expect(editor.attributionMarks).toHaveLength(1);
        transport.emit('provenance.changed', { projectId: 'p1', path: '/work/app/other.ts', chatId: 'chat-a', turnId: 'turn-1', live: true });
        await settleAll();
        expect(transport.calls.filter((call) => call.type === 'provenance.read')).toHaveLength(1);

        transport.emit('provenance.changed', { projectId: 'p1', path: FILE.path, chatId: 'chat-a', turnId: 'turn-1', live: true });
        await settleAll();
        expect(transport.calls.filter((call) => call.type === 'provenance.read')).toHaveLength(2);
        expect(editor.attributionMarks.map((mark) => [mark.startLine, mark.endLine])).toEqual([[2, 3]]);
        expect(editor.remoteCursors[0]!.name).toBe('Claude Code');
    });

    test('a new text on disk for the draft asks again, and unmounting clears what was drawn', async () => {
        const { transport, editor, mounted } = mount(result(2, 1, 1));
        await settleAll();
        const asked = transport.calls.length;

        useTextDrafts.setState({ rows: { [KEY]: { disk: TEXT, mtime: 2, text: TEXT, saving: false, problem: null } } });
        await settleAll();
        expect(transport.calls.length).toBe(asked + 1);
        expect(editor.attributionMarks).toHaveLength(1);

        mounted.unmount();
        expect(editor.attributionMarks).toEqual([]);
    });
});

describe('a turn whose end was missed', () => {
    const chatKey = endpointKey(FILE.endpointId, 'chat-a');
    const status = (activeTurnId: string | null) => ({ statusByKey: { [chatKey]: { info: { activeTurnId } } } }) as never;

    afterEach(() => {
        useChats.setState({ statusByKey: {} });
    });

    test('the chat list of a fresh socket saying the turn is over takes the chip and the cursor away', async () => {
        const { transport, editor, mounted } = mount(result(1, 2, 3));
        await settleAll();
        useChats.setState(status('turn-1'));
        transport.emit('provenance.changed', { projectId: 'p1', path: FILE.path, chatId: 'chat-a', turnId: 'turn-1', live: true });
        await settleAll();
        expect(mounted.changes.getState().live).not.toBeNull();
        expect(editor.remoteCursors).toHaveLength(1);

        useChats.setState(status(null));
        expect(mounted.changes.getState().live).toBeNull();
        expect(editor.remoteCursors).toEqual([]);
    });

    test('an editor that is gone stops listening to the chats', async () => {
        const { transport, mounted } = mount(result(1, 2, 3));
        await settleAll();
        transport.emit('provenance.changed', { projectId: 'p1', path: FILE.path, chatId: 'chat-a', turnId: 'turn-1', live: true });
        await settleAll();
        mounted.unmount();
        useChats.setState(status(null));
        expect(mounted.changes.getState().live).not.toBeNull();
    });
});

describe('the other side of a draft', () => {
    test('the runs are mapped onto the version that moved under the draft, so what merged in carries the agent bar', async () => {
        const transport = new FakeLanguageTransport();
        transport.answers.set('provenance.read', () => result(5, 2, 2));
        const editor = new FakeEditorEngine().mount({} as HTMLElement, { text: TEXT, theme: 'light' });
        const incoming = 'one\nTWO\nthree\n';
        useTextDrafts.setState({
            rows: { [KEY]: { disk: TEXT, mtime: 1, text: TEXT, saving: false, problem: { kind: 'changed' }, incoming: { text: incoming, mtime: 5 } } }
        });
        const mounted = mountAgentChanges(editor, transport, FILE, () => [], APP);
        mounted.changes.configure({ mode: 'gutter', attribution: true });
        await settleAll();
        editor.setText(incoming);
        await settleAll();
        expect(editor.attributionMarks.map((mark) => [mark.startLine, mark.endLine])).toEqual([[2, 2]]);
        mounted.unmount();
    });
});

describe('two editors on one file in Review mode', () => {
    test('Keep in one editor takes the change out of the other, and the machine is told once', async () => {
        const transport = new FakeLanguageTransport();
        const answer = { ...result(1, 2, 2) };
        transport.answers.set('provenance.read', () => answer);
        transport.answers.set('provenance.review', (payload: { state: 'kept' | 'undone' }) => {
            answer.runs = answer.runs.map((run) => ({ ...run, review: payload.state }));
            return { updated: 1 };
        });
        useTextDrafts.setState({ rows: { [KEY]: { disk: TEXT, mtime: 1, text: TEXT, saving: false, problem: null } } });
        const editors = [0, 1].map(() => new FakeEditorEngine().mount({} as HTMLElement, { text: TEXT, theme: 'light' }));
        const mounted = editors.map((editor) => {
            const one = mountAgentChanges(editor, transport, FILE, () => [], APP);
            one.changes.configure({ mode: 'review', attribution: true });
            return one;
        });
        await settleAll();
        expect(editors.map((editor) => editor.lineActionsByOwner.get('review')?.length)).toEqual([1, 1]);

        mounted[0]!.review.keep('r1');
        expect(editors.map((editor) => editor.lineActionsByOwner.get('review')?.length)).toEqual([undefined, undefined]);
        await settleAll();
        expect(transport.callsOf('provenance.review')).toHaveLength(1);

        mounted[0]!.unmount();
        mounted[1]!.unmount();
    });
});
