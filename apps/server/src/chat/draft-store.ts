import type { Clock } from '@adecore/agents/coordination';
import { StoredDraftSchema, type DraftSetPayload, type DraftSetResult, type StoredDraft } from '@ruimte/contracts';
import { z } from 'zod';
import { ClientSinks } from '../client-sinks.ts';
import { JsonFileStore } from '../json-file-store.ts';
import type { SessionSink } from '../wire.ts';

// Past this the oldest go, first the ones that were sent. A device keeps its own copy either way.
const MAX_DRAFTS = 500;

const EntrySchema = StoredDraftSchema.extend({ projectId: z.string() });
type Entry = z.infer<typeof EntrySchema>;

const DraftFileSchema = z.object({ drafts: z.array(EntrySchema) });

interface DraftStoreOptions {
    path?: string;
    clock: Pick<Clock, 'now'>;
    /* The project a chat is in; null for one no open project has. */
    projectOf(chatId: string): string | null;
}

function wireOf({ projectId: _projectId, ...draft }: Entry): StoredDraft {
    return draft;
}

/*
 * What a person typed in each chat and did not send, one per chat and shared by their devices. It
 * lives under `$RUIMTE_HOME` and never in a project file. A save names the rev it was typed over and
 * is refused once another device saved something else, so no text goes without a person choosing.
 */
export class DraftStore {
    private readonly entries = new Map<string, Entry>();
    private readonly sinks = new ClientSinks();
    private readonly file: JsonFileStore<z.infer<typeof DraftFileSchema>>;
    private readonly options: DraftStoreOptions;
    private lastRev = 0;

    constructor(options: DraftStoreOptions) {
        this.options = options;
        this.file = new JsonFileStore(options.path, DraftFileSchema, 'drafts start empty', { secret: true });

        for (const entry of this.file.read()?.drafts ?? []) {
            this.entries.set(entry.chatId, entry);
            this.lastRev = Math.max(this.lastRev, entry.rev);
        }
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    list(): StoredDraft[] {
        return [...this.entries.values()].map(wireOf);
    }

    /* Null for a chat no open project has. `clientId` hears nothing of its own save, `device` is what the others read. */
    set(clientId: string, device: string | undefined, { chatId, draft, baseRev, files }: DraftSetPayload): DraftSetResult | null {
        const projectId = this.options.projectOf(chatId);

        if (projectId === null) {
            return null;
        }

        const held = this.entries.get(chatId);

        if (held !== undefined && JSON.stringify(held.draft) === JSON.stringify(draft)) {
            return { saved: true, current: wireOf(held) };
        }

        // Over a draft that was sent there is nothing to lose.
        if (held !== undefined && held.draft !== null && held.rev !== baseRev) {
            return { saved: false, current: wireOf(held) };
        }

        this.lastRev = Math.max(this.options.clock.now(), this.lastRev + 1);

        const entry: Entry = {
            projectId,
            chatId,
            rev: this.lastRev,
            draft,
            ...(device === undefined ? {} : { device }),
            ...(draft === null || files === undefined ? {} : { files })
        };

        this.entries.set(chatId, entry);
        this.prune();
        this.save();

        const current = wireOf(entry);

        for (const other of this.sinks.clientIds()) {
            if (other !== clientId) {
                this.sinks.to(other, { event: 'draft.changed', payload: current });
            }
        }

        return { saved: true, current };
    }

    /* For `ProjectIndex.onPlaces`: a chat that is gone takes its draft along, and one that moved keeps it. */
    places(projectId: string, ids: ReadonlySet<string>): void {
        let changed = false;

        for (const entry of [...this.entries.values()]) {
            if (entry.projectId !== projectId || ids.has(entry.chatId)) {
                continue;
            }

            const elsewhere = this.options.projectOf(entry.chatId);
            changed = true;

            if (elsewhere === null || elsewhere === projectId) {
                this.entries.delete(entry.chatId);
            } else {
                this.entries.set(entry.chatId, { ...entry, projectId: elsewhere });
            }
        }

        if (changed) {
            this.save();
        }
    }

    private prune(): void {
        const over = this.entries.size - MAX_DRAFTS;

        if (over <= 0) {
            return;
        }

        const oldest = [...this.entries.values()].sort((a, b) => Number(a.draft !== null) - Number(b.draft !== null) || a.rev - b.rev);

        for (const { chatId } of oldest.slice(0, over)) {
            this.entries.delete(chatId);
        }
    }

    private save(): void {
        this.file.write({ drafts: [...this.entries.values()] });
    }
}
