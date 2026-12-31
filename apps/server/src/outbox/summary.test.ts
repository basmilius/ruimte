import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { ManualClock } from '@adecore/agents/testing';
import { compileUi } from '@adecore/intelligent-ui';
import type { ChatItem, ChatNoteItem, ChatTurnItem, ProjectCanvasView } from '@ruimte/contracts';
import { assistantTexts, turnsOf } from '../chat/chat-test-helpers.ts';
import { leadProject, removeNodes, sayAndSettle, writeTranscript } from '../chat/lead-chat-test-helpers.ts';
import { RUIMTE_UI_FENCE } from '../context/ui-fence.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, releasedProject, type TestDaemon } from '../testing/test-daemon.ts';
import { answerOf, SUMMARY_MAX_BYTES, summaryNoteId, summaryPrompt, summaryTexts } from './summary.ts';

function summaryNotes(items: readonly ChatItem[]): ChatNoteItem[] {
    return items.filter((item): item is ChatNoteItem => item.kind === 'note' && item.from !== undefined);
}

describe('a fork summarizing for its original', () => {
    let root: string;
    let home: string;
    let folder: string;
    let store: ProjectStore;
    let projectId: string;
    let daemon: TestDaemon;

    const boot = async (): Promise<void> => {
        daemon = await bootTestDaemon({ home, store, clock: new ManualClock() });
    };

    beforeEach(async () => {
        ({ root, home, folder, store, projectId } = await releasedProject('ruimte-summary-', leadProject()));
        await boot();
    });

    afterEach(async () => {
        await daemon.stop();
        store.closeAll();
        await rm(root, { recursive: true, force: true });
    });

    const items = (chatId: string): ChatItem[] => daemon.chats.get(chatId)?.thread.list() ?? [];

    const say = (chatId: string, text: string): Promise<void> => sayAndSettle(daemon, chatId, text);

    /* An original of two turns and a fork after its first, with the transcript Claude Code would have written. */
    const forked = async (): Promise<string> => {
        await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
        await say('chat-lead', 'alpha');
        await say('chat-lead', 'bravo');
        const turns = items('chat-lead').filter((item) => item.kind === 'turn');
        await writeTranscript(daemon, folder, turns);
        const answer = await daemon.request('chat.fork', { chatId: 'chat-lead', turnId: turns[0]!.id });
        const { nodeId } = (answer as { result: { nodeId: string } }).result;
        await daemon.chats.create({ chatId: nodeId });
        await say(nodeId, 'found it');
        return nodeId;
    };

    const summarize = async (forkId: string): Promise<ChatTurnItem> => {
        const answer = await daemon.request('chat.summarize', { chatId: forkId });
        expect(answer).toMatchObject({ ok: true });
        const { turnId } = (answer as { result: { turnId: string } }).result;
        await daemon.until(() => turnsOf(items(forkId)).some((turn) => turn.id === turnId && turn.state === 'done'));
        return turnsOf(items(forkId)).find((turn) => turn.id === turnId)!;
    };

    test('the fork writes it in a turn of its own, and the original gets one note and one preamble for its next prompt', async () => {
        const forkId = await forked();
        const turn = await summarize(forkId);
        expect(turn).toMatchObject({ origin: 'agent', summaryFor: 'chat-lead', label: 'Summary for Lexer' });
        const answer = assistantTexts(items(forkId)).at(-1)!;
        expect(answer).toContain(summaryPrompt({ id: 'chat-lead', kind: 'node' }, 1));

        await daemon.until(() => summaryNotes(items('chat-lead')).length === 1);
        await daemon.worker.settled();
        const [note] = summaryNotes(items('chat-lead'));
        expect(note).toMatchObject({ id: summaryNoteId(turn.id), from: forkId, level: 'info', turnId: null });
        expect(note!.text).toStartWith(`Summary from fork Lexer (fork) (node ${forkId})\n\n${answer}`);
        expect(daemon.chats.get('chat-lead')!.preambles).toHaveLength(1);

        await say('chat-lead', 'go on');
        const reply = assistantTexts(items('chat-lead')).at(-1)!;
        expect(reply).toContain(`Ruimte: a fork of this conversation, node ${forkId} ("Lexer (fork)"), forked after your turn 1, reports what it found:`);
        expect(reply).toEndWith('go on');
        await say('chat-lead', 'and then');
        expect(assistantTexts(items('chat-lead')).at(-1)).toBe('echo: and then');

        // The line back from the fork, once, however often it reports.
        const linesBack = async () =>
            ((await store.read(projectId)).views[0] as ProjectCanvasView).edges.filter((edge) => edge.from === forkId && edge.to === 'chat-lead');
        expect(await linesBack()).toHaveLength(1);
        await summarize(forkId);
        await daemon.until(() => summaryNotes(items('chat-lead')).length === 2);
        await daemon.worker.settled();
        expect(await linesBack()).toHaveLength(1);
    });

    test('an original in a turn gets the note at once and the preamble with the prompt after it', async () => {
        const forkId = await forked();
        await daemon.chats.send('chat-lead', 'slow');
        await daemon.until(() => daemon.chats.get('chat-lead')?.info.activeTurnId !== null);
        await summarize(forkId);
        await daemon.until(() => summaryNotes(items('chat-lead')).length === 1);
        expect(daemon.chats.get('chat-lead')!.info.activeTurnId).not.toBeNull();

        await daemon.chats.cancel('chat-lead');
        await daemon.until(() => daemon.chats.get('chat-lead')?.info.activeTurnId === null);
        await say('chat-lead', 'go on');
        expect(assistantTexts(items('chat-lead')).at(-1)).toContain('reports what it found');
    });

    test('a restart between the fork settling and the delivery loses nothing and delivers nothing twice', async () => {
        const forkId = await forked();
        const turn = await summarize(forkId);
        await daemon.until(() => daemon.enqueued.some((work) => work.kind === 'deliver-summary'));
        expect(summaryNotes(items('chat-lead'))).toHaveLength(0);
        const [owed] = daemon.outbox.list();

        await daemon.stop();
        // The delivery under way at the stop comes after the chats are written, so it leaves the whole of it to the next start.
        await daemon.worker.settled();
        expect(summaryNotes(items('chat-lead'))).toHaveLength(0);
        expect(daemon.outbox.list().map((entry) => entry.id)).toEqual([owed!.id]);

        await boot();
        await daemon.chats.create({ chatId: 'chat-lead' });
        // The worker takes up what was owed beside the start, so it may be idle before it has begun.
        await daemon.until(() => summaryNotes(items('chat-lead')).length === 1);
        await daemon.worker.settled();

        // The same entry once more, as a crash after the note and before the entry went would leave it.
        await daemon.worker.enqueue(projectId, 'chat-lead', {
            kind: 'deliver-summary',
            payload: owed!.kind === 'deliver-summary' ? owed!.payload : { forkId, turnId: turn.id, text: '' }
        });
        await daemon.worker.settled();
        expect(summaryNotes(items('chat-lead'))).toHaveLength(1);
        expect(daemon.chats.get('chat-lead')!.preambles).toHaveLength(1);
    });

    test('an original deleted while the fork writes, or before the delivery, is said in the fork', async () => {
        const forkId = await forked();
        const warnings = () => items(forkId).filter((item) => item.kind === 'note' && item.text.startsWith('The summary could not be delivered'));
        await removeNodes(store, projectId, ['chat-lead']);
        // The turn a summary opened while the original was still there settles once it is gone.
        const turnId = (await daemon.chatManager.openSummaryTurn(forkId, { text: 'sum up', label: 'Summary', note: 'Writing', summaryFor: 'chat-lead' }))!;
        await daemon.until(() => warnings().length === 1);

        // Owed before the original went, so the prune of what is gone comes ahead of the delivery.
        await daemon.outbox.put(projectId, 'chat-lead', { kind: 'deliver-summary', payload: { forkId, turnId, text: 'found it' } }, 0, 0);
        await daemon.outbox.prune(projectId, new Set([forkId]));
        daemon.worker.start();
        await daemon.worker.settled();
        expect(warnings()).toHaveLength(2);
    });

    test('a chat that is no fork is refused, and so is a fork whose original left the project', async () => {
        const forkId = await forked();
        expect(await daemon.request('chat.summarize', { chatId: 'chat-lead' })).toMatchObject({ ok: false, error: { code: 'not-a-fork' } });
        await removeNodes(store, projectId, ['chat-lead']);
        expect(await daemon.request('chat.summarize', { chatId: forkId })).toMatchObject({ ok: false, error: { code: 'original-gone' } });
    });
});

describe('summaryTexts', () => {
    test('a summary over the cap is cut on a whole character and points at the fork for the rest', () => {
        const long = `${'a'.repeat(SUMMARY_MAX_BYTES - 1)}é and more`;
        const { note, preamble } = summaryTexts(long, { id: 'chat-fork', title: 'Lexer (fork)', kind: 'view' }, null);
        expect(note).toStartWith('Summary from fork Lexer (fork) (view chat-fork)');
        expect(note).toContain(`${'a'.repeat(SUMMARY_MAX_BYTES - 1)}\n\n[The summary was cut at 8 KiB; context_read on chat-fork shows the whole fork.]`);
        expect(note).not.toContain('and more');
        expect(preamble).toStartWith('Ruimte: a fork of this conversation, view chat-fork ("Lexer (fork)"), forked, reports what it found:');
        expect(preamble).toEndWith('(The whole fork is readable with context_read on chat-fork.)');
    });
});

test('a summary reads a UI block of the answer as its readable fallback, never its source', () => {
    const text = 'Found it.\n```ruimte-ui\n<Summary>Two files changed</Summary>\n```';
    const items: ChatItem[] = [
        {
            id: 'answer',
            kind: 'assistant',
            createdAt: 1,
            turnId: 'turn',
            text,
            streaming: false,
            ui: compileUi(text, { id: 'answer', final: true, fenceLanguage: RUIMTE_UI_FENCE, now: () => 0 })
        }
    ];
    const answer = answerOf(items, 'turn');
    expect(answer).toContain('Two files changed');
    expect(answer).not.toContain('<Summary>');
    expect(answer).not.toContain(RUIMTE_UI_FENCE);
});
