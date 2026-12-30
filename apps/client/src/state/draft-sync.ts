import {
    EMPTY_DRAFT,
    isEmptyDraft,
    joinDrafts,
    listenDrafts,
    packDraft,
    readDraft,
    setDraft,
    unpackDraft,
    useDrafts,
    type ChatDraft
} from '@adecore/agents-react/chat';
import { useChats } from '@adecore/agents-react/state';
import { draftFits, type DraftContent, type StoredDraft } from '@ruimte/contracts';
import { z } from 'zod';
import { create } from 'zustand';
import { dropEndpoint, endpointKey, isOfEndpoint, splitKey } from '@/state/keys';
import { storedJson } from '@/state/stored-json';
import { fireAndForget, readOnEveryOpen, type Transport } from '@/transport-api/transport';

/*
 * The draft of a chat on every device of the person. The composer's own copy in this browser stays the
 * source: a change goes to the machine once the typing pauses, and what another device saved replaces
 * the copy here only when nothing was typed here since the two were last the same.
 */

/* How long a person has to stop typing before their draft leaves, and before another one may take its place. */
export const DRAFT_PAUSE_MS = 1_000;

/* The save of the machine the copy here was last the same as, and whether it changed here since. */
interface Known {
    readonly rev: number;
    readonly dirty: boolean;
}

/* By `endpointKey`. In storage beside the drafts themselves, so a change made while the link was down is still one after a reload. */
const stored = storedJson<Record<string, Known>>('ruimte.draft-sync', z.record(z.string(), z.object({ rev: z.number(), dirty: z.boolean() })));

/* What storage would not take, for as long as the page lives. */
const unstored = new Map<string, Known>();

function knownOf(key: string): Known | undefined {
    return unstored.get(key) ?? stored.read()?.[key];
}

function know(key: string, known: Known): void {
    const current = knownOf(key);

    if (current?.rev === known.rev && current.dirty === known.dirty) {
        return;
    }

    if (stored.write({ ...stored.read(), [key]: known })) {
        unstored.delete(key);
    } else {
        unstored.set(key, known);
    }
}

interface DraftSyncStore {
    /* What another device saved while something else stands here, until a person chooses. By `endpointKey`. */
    conflicts: Readonly<Record<string, StoredDraft>>;
    /* The draft in the composer came from another device and nobody touched it since. */
    arrived: Readonly<Record<string, StoredDraft>>;
}

export const useDraftSync = create<DraftSyncStore>(() => ({ conflicts: {}, arrived: {} }));

function put(field: keyof DraftSyncStore, key: string, draft: StoredDraft | null): void {
    useDraftSync.setState((state) => {
        if (draft === null && state[field][key] === undefined) {
            return state;
        }

        const { [key]: _gone, ...rest } = state[field];

        return { ...state, [field]: draft === null ? rest : { ...rest, [key]: draft } };
    });
}

/* What travels of a draft: all but its files, whose places in the text become the labels a person can read. */
function contentOf(draft: ChatDraft): DraftContent | null {
    const { text, quotes, mentions, skills, chats, references, referenceNames } = packDraft(draft, { files: false });

    if (text.trim() === '') {
        return null;
    }

    return { text, quotes, mentions, skills, chats, references, referenceNames };
}

/*
 * Whether two drafts say the same. The quotes stay out of it: their words are in the text, and a machine from
 * before them hands a draft back without, which would otherwise be saved again for good.
 */
function sameContent(first: DraftContent | null, second: DraftContent | null): boolean {
    const read = (draft: DraftContent): string =>
        JSON.stringify([draft.text, draft.mentions ?? [], draft.skills ?? [], draft.chats ?? [], draft.references ?? []]);

    return first === null || second === null ? first === second : read(first) === read(second);
}

export type DraftChoice = 'mine' | 'theirs' | 'both';

const machines = new Map<string, DraftSync>();
let stopListening: (() => void) | null = null;

class DraftSync {
    private readonly endpointId: string;
    private readonly transport: Transport;
    private readonly answers: () => boolean;
    private readonly held = new Map<string, StoredDraft>();
    /* The chats with a composer on screen here, for one the machine has not listed yet. */
    private readonly shown = new Set<string>();
    private readonly pauses = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly sending = new Set<string>();
    private readonly off: (() => void)[];
    private generation = 0;
    /* Whether this link named every draft of the machine. Before that, one that was sent elsewhere still looks unsaved here. */
    private listed = false;
    private listing = false;
    /* Something changed while the list was read, which nothing brings up again if that read fails. */
    private missed = false;

    constructor(endpointId: string, transport: Transport, answers: () => boolean) {
        this.endpointId = endpointId;
        this.transport = transport;
        this.answers = answers;
        this.off = [
            transport.on('draft.changed', (draft) => this.receive(draft)),
            readOnEveryOpen(
                transport,
                () => this.list(),
                () => {
                    this.generation++;
                    this.listed = false;
                    this.listing = false;
                    this.sending.clear();
                }
            )
        ];
    }

    dispose(): void {
        this.generation++;
        this.off.forEach((off) => off());
        this.pauses.forEach((pause) => clearTimeout(pause));
        this.pauses.clear();
        useDraftSync.setState(({ conflicts, arrived }) => ({
            conflicts: dropEndpoint(conflicts, this.endpointId),
            arrived: dropEndpoint(arrived, this.endpointId)
        }));
    }

    show(chatId: string): void {
        this.shown.add(chatId);
        this.settle(chatId);
    }

    /* A person changed the draft here. One that was sent or emptied leaves at once, since nothing more is coming. */
    changed(chatId: string, emptied: boolean): void {
        const key = this.keyOf(chatId);
        const known = knownOf(key);

        if (known !== undefined) {
            know(key, { ...known, dirty: true });
        } else if (!this.owns(chatId)) {
            return;
        }

        put('arrived', key, null);
        clearTimeout(this.pauses.get(chatId));
        this.pauses.set(
            chatId,
            setTimeout(
                () => {
                    this.pauses.delete(chatId);
                    this.settle(chatId);
                },
                emptied ? 0 : DRAFT_PAUSE_MS
            )
        );
    }

    choose(chatId: string, choice: DraftChoice): void {
        const key = this.keyOf(chatId);
        const theirs = useDraftSync.getState().conflicts[key];

        if (theirs === undefined) {
            return;
        }

        if (choice === 'theirs') {
            this.take(theirs);
            return;
        }

        if (choice === 'both' && theirs.draft !== null) {
            setDraft(chatId, joinDrafts(readDraft(chatId), unpackDraft(theirs.draft)).draft);
        }

        know(key, { rev: theirs.rev, dirty: true });
        put('conflicts', key, null);
        this.settle(chatId);
    }

    private keyOf(chatId: string): string {
        return endpointKey(this.endpointId, chatId);
    }

    private owns(chatId: string): boolean {
        return this.shown.has(chatId) || useChats.getState().statusByKey[this.keyOf(chatId)] !== undefined;
    }

    private receive(draft: StoredDraft): void {
        if (draft.rev > (this.held.get(draft.chatId)?.rev ?? -1)) {
            this.held.set(draft.chatId, draft);
            this.settle(draft.chatId);
        }
    }

    private list(): void {
        if (!this.answers()) {
            return;
        }

        if (this.listing) {
            this.missed = true;
            return;
        }

        const { generation } = this;
        this.listing = true;
        this.missed = false;

        const read = this.refresh().finally(() => {
            if (generation !== this.generation) {
                return;
            }

            this.listing = false;

            if (!this.listed && this.missed) {
                this.list();
            }
        });

        void fireAndForget('draft.list', read);
    }

    private async refresh(): Promise<void> {
        const generation = this.generation;
        const before = new Map(this.held);
        const { drafts } = await this.transport.request('draft.list', {});

        if (generation !== this.generation) {
            return;
        }

        const listed = new Map(drafts.map((draft) => [draft.chatId, draft]));

        // A save told while the list was on its way is the newer of the two, also of a chat the list does not name yet.
        for (const [chatId, draft] of this.held) {
            if (draft.rev > (listed.get(chatId)?.rev ?? before.get(chatId)?.rev ?? -1)) {
                listed.set(chatId, draft);
            }
        }

        this.listed = true;
        this.held.clear();
        listed.forEach((draft, chatId) => this.held.set(chatId, draft));
        this.forgetGone();

        for (const chatId of new Set([...listed.keys(), ...useDrafts.getState().ids, ...this.shown])) {
            if (listed.has(chatId) || this.owns(chatId)) {
                this.settle(chatId);
            }
        }
    }

    /* What the machine no longer keeps a draft of, so a copy here is one it never had. */
    private forgetGone(): void {
        const all = stored.read() ?? {};
        const kept = Object.entries(all).filter(([key]) => !isOfEndpoint(key, this.endpointId) || this.held.has(splitKey(key).id));

        if (kept.length < Object.keys(all).length) {
            stored.write(Object.fromEntries(kept));
        }

        for (const key of unstored.keys()) {
            if (isOfEndpoint(key, this.endpointId) && !this.held.has(splitKey(key).id)) {
                unstored.delete(key);
            }
        }
    }

    /* Brings the copy here and the one on the machine together, unless a person is typing or a save is on its way. */
    private settle(chatId: string): void {
        if (this.transport.status !== 'open') {
            return;
        }

        if (!this.listed) {
            // The read at the start of this link failed, or is still on its way.
            this.list();
            return;
        }

        if (this.pauses.has(chatId) || this.sending.has(chatId)) {
            return;
        }

        const key = this.keyOf(chatId);
        const known = knownOf(key);
        const theirs = this.held.get(chatId);
        const mine = contentOf(readDraft(chatId));

        if (theirs === undefined) {
            if (mine !== null) {
                this.send(chatId, mine, null);
            }

            return;
        }

        // Read as the composer would, since one from before `quotes` holds its quote beside the text.
        if (sameContent(mine, theirs.draft === null ? null : contentOf(unpackDraft(theirs.draft)))) {
            know(key, { rev: theirs.rev, dirty: false });
            put('conflicts', key, null);
        } else if (known !== undefined && known.rev === theirs.rev && (known.dirty || mine !== null)) {
            put('conflicts', key, null);
            this.send(chatId, mine, theirs.rev);
        } else if (mine === null || known?.dirty === false) {
            this.take(theirs);
        } else if (theirs.draft === null) {
            // Sent over there, and what was typed here since is something else.
            put('conflicts', key, null);
            this.send(chatId, mine, theirs.rev);
        } else {
            put('conflicts', key, theirs);
        }
    }

    /* Another device's draft in place of the one here. The files here stay, since they are nowhere else. */
    private take(theirs: StoredDraft): void {
        const { chatId, draft, rev } = theirs;
        const key = this.keyOf(chatId);
        const { attachments } = readDraft(chatId);

        know(key, { rev, dirty: false });
        setDraft(chatId, { ...(draft === null ? EMPTY_DRAFT : unpackDraft(draft)), attachments });
        put('conflicts', key, null);
        put('arrived', key, draft === null ? null : theirs);
    }

    private send(chatId: string, draft: DraftContent | null, baseRev: number | null): void {
        // It stays on this device, as every draft did before.
        if (draft !== null && !draftFits(draft)) {
            return;
        }

        const { generation } = this;
        const files = readDraft(chatId).attachments.length;
        this.sending.add(chatId);

        const save = async (): Promise<void> => {
            const { saved, current } = await this.transport.request('draft.set', {
                chatId,
                draft,
                baseRev,
                ...(draft === null || files === 0 ? {} : { files })
            });

            if (generation !== this.generation) {
                return;
            }

            this.sending.delete(chatId);

            // One told by an event meanwhile may already be newer than this answer.
            if (current.rev >= (this.held.get(chatId)?.rev ?? 0)) {
                this.held.set(chatId, current);
            }

            if (saved) {
                know(this.keyOf(chatId), { rev: current.rev, dirty: !sameContent(contentOf(readDraft(chatId)), draft) });
            } else if (current.rev === baseRev) {
                // Refused over the very save it named: asking again would only repeat it.
                return;
            }

            this.settle(chatId);
        };

        void fireAndForget(
            'draft.set',
            save().catch((e: unknown) => {
                if (generation === this.generation) {
                    this.sending.delete(chatId);
                }

                throw e;
            })
        );
    }
}

/* A composer of this chat came on screen, which is also how a chat the machine never listed is known to be its. */
export function showDraftOf(endpointId: string, chatId: string): void {
    machines.get(endpointId)?.show(chatId);
}

/* A draft put in with `setDraft`, which tells no listener, was still a person's doing. */
export function noteDraftChange(chatId: string): void {
    const emptied = isEmptyDraft(readDraft(chatId));

    machines.forEach((sync) => sync.changed(chatId, emptied));
}

export function chooseDraft(endpointId: string, chatId: string, choice: DraftChoice): void {
    machines.get(endpointId)?.choose(chatId, choice);
}

export function watchDrafts(endpointId: string, transport: Transport, answers: () => boolean): () => void {
    const sync = new DraftSync(endpointId, transport, answers);

    machines.set(endpointId, sync);
    stopListening ??= listenDrafts((chatId, draft) => machines.forEach((machine) => machine.changed(chatId, isEmptyDraft(draft))));

    return () => {
        sync.dispose();

        if (machines.get(endpointId) === sync) {
            machines.delete(endpointId);
        }

        if (machines.size === 0) {
            stopListening?.();
            stopListening = null;
        }
    };
}
