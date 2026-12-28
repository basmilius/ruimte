import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ChatStore, type BackendEvent } from '@adecore/agents/chat';
import type { ChatCheckpointDiff, ChatEvent, ChatInfo, ChatItem, ChatTurnItem } from '@ruimte/contracts';
import type { CheckpointService } from '../git/checkpoints.ts';
import { untilChecked } from '../until-test-helpers.ts';
import type { SessionEvent } from '../wire.ts';

export function turnsOf(items: readonly ChatItem[]): ChatTurnItem[] {
    return items.filter((item): item is ChatTurnItem => item.kind === 'turn');
}

export function assistantTexts(items: readonly ChatItem[]): string[] {
    return items.flatMap((item) => (item.kind === 'assistant' ? [item.text] : []));
}

/* What a backend reported, with a wait for the first event that fits (one already seen counts). */
export class BackendEventLog {
    readonly events: BackendEvent[] = [];
    private readonly waits = untilChecked();

    readonly onEvent = (event: BackendEvent): void => {
        this.events.push(event);
        this.waits.recheck();
    };

    async until(predicate: (event: BackendEvent) => boolean): Promise<BackendEvent> {
        await this.waits.until(() => this.events.some(predicate));
        return this.events.find(predicate)!;
    }

    get sessionId(): string {
        return (this.events.find((event) => event.type === 'session') as { agentSessionId: string }).agentSessionId;
    }
}

export async function usageLines(directory: string): Promise<unknown[]> {
    const [file] = await readdir(directory);
    return (await readFile(join(directory, file!), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
}

/*
 * What one client of a chat has seen. `until` is checked again on every event instead of on a
 * clock, so a test waits exactly as long as the chat takes and a wait that never ends is a bug.
 */
export class ChatRecorder {
    readonly events: ChatEvent[] = [];
    readonly items = new Map<string, ChatItem>();
    /* What `chat.status` told this client, which needs no attach at all. */
    readonly statuses: ChatInfo[] = [];
    info: ChatInfo | null = null;
    private readonly waits = untilChecked();

    sink() {
        return (event: SessionEvent): void => {
            if (event.event === 'chat.status') {
                this.statuses.push(event.payload.info);
                this.waits.recheck();
                return;
            }
            if (event.event !== 'chat.event') {
                return;
            }
            const chatEvent = event.payload.event;
            this.events.push(chatEvent);
            if (chatEvent.type === 'item') {
                this.items.set(chatEvent.item.id, chatEvent.item);
            } else if (chatEvent.type === 'delta') {
                const item = this.items.get(chatEvent.itemId);
                if (item?.kind === 'assistant') {
                    this.items.set(item.id, { ...item, text: item.text + chatEvent.text });
                }
            } else if (chatEvent.type === 'reset') {
                this.items.clear();
                this.info = chatEvent.info;
            } else {
                this.info = chatEvent.info;
            }
            this.waits.recheck();
        };
    }

    until(check: () => boolean): Promise<void> {
        return this.waits.until(check);
    }

    get idle(): boolean {
        return this.info?.status === 'idle' && this.info.running && this.info.activeTurnId === null;
    }

    get crashed(): boolean {
        return this.info?.running === false && this.info.status === 'error';
    }

    untilIdle(): Promise<void> {
        return this.until(() => this.idle);
    }

    ofKind<K extends ChatItem['kind']>(kind: K): Array<Extract<ChatItem, { kind: K }>> {
        return [...this.items.values()].filter((item): item is Extract<ChatItem, { kind: K }> => item.kind === kind);
    }
}

type ChatRecord = { info: ChatInfo; items: ChatItem[] };

type ChatStoreWriteRest = Parameters<ChatStore['write']> extends [string, ChatInfo, ChatItem[], ...infer Rest] ? Rest : never;

/* A store that says when a write landed, so a test reads the file after the write and not after a guess. */
export class RecordingStore extends ChatStore {
    // Every write as it lands and every delete as it is asked for, in that order.
    readonly calls: string[] = [];
    private readonly latest = new Map<string, ChatRecord>();
    private readonly waits = untilChecked();
    private held: { chatId: string; gate: Promise<void>; entered(): void; landed(): void } | null = null;

    holdNextWrite(chatId: string): { entered: Promise<void>; release(): void; landed: Promise<void> } {
        const gate = Promise.withResolvers<void>();
        const entered = Promise.withResolvers<void>();
        const landed = Promise.withResolvers<void>();
        this.held = { chatId, gate: gate.promise, entered: entered.resolve, landed: landed.resolve };
        return { entered: entered.promise, release: gate.resolve, landed: landed.promise };
    }

    override async delete(chatId: string): Promise<void> {
        this.calls.push(`delete ${chatId}`);
        await super.delete(chatId);
    }

    override async write(chatId: string, info: ChatInfo, items: ChatItem[], ...rest: ChatStoreWriteRest): Promise<number> {
        const held = this.held?.chatId === chatId ? this.held : null;
        if (held !== null) {
            this.held = null;
            held.entered();
            await held.gate;
        }
        const size = await super.write(chatId, info, items, ...rest);
        this.calls.push(`write ${chatId}`);
        held?.landed();
        this.latest.set(chatId, { info, items });
        this.waits.recheck();
        return size;
    }

    written(chatId: string, check: (record: ChatRecord) => boolean): Promise<void> {
        return this.waits.until(() => {
            const latest = this.latest.get(chatId);
            return latest !== undefined && check(latest);
        });
    }
}

/* Checkpoints without git: every turn gets the same tree and every diff the same answer. */
export class FakeCheckpoints implements CheckpointService {
    private readonly tree: string | null;
    private readonly answer: ChatCheckpointDiff | null;
    private readonly handedOut: Promise<unknown>[] = [];

    constructor(tree: string | null, answer: ChatCheckpointDiff | null) {
        this.tree = tree;
        this.answer = answer;
    }

    take(): Promise<string | null> {
        const taken = Promise.resolve(this.tree);
        this.handedOut.push(taken);
        return taken;
    }

    diff(): Promise<ChatCheckpointDiff | null> {
        const diffed = Promise.resolve(this.answer);
        this.handedOut.push(diffed);
        return diffed;
    }

    settle(): Promise<{ diff: ChatCheckpointDiff; after: string } | null> {
        const settled = Promise.resolve(this.answer === null || this.tree === null ? null : { diff: this.answer, after: this.tree });
        this.handedOut.push(settled);
        return settled;
    }

    head(): Promise<string | null> {
        return Promise.resolve(null);
    }

    /* Resolves once every answer handed out so far, and whatever those answers set off, has settled. */
    async settled(): Promise<void> {
        let count = -1;
        while (count !== this.handedOut.length) {
            count = this.handedOut.length;
            await Promise.all(this.handedOut);
        }
    }
}
