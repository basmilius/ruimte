import { existsSync, renameSync } from 'node:fs';
import { CodedError } from '@adecore/agents';
import { ChatSendResultSchema, HomeChatSchema, type ChatSendResult, type HomeChat, type HomeDevice } from '@ruimte/contracts';
import { z } from 'zod';
import { errorText } from '../error-text.ts';
import { JsonFileStore } from '../json-file-store.ts';

/* A card as an agent wrote it. `ui` is its markup, which is compiled again for the wire and never sent as it is. */
const StoredCardSchema = z.looseObject({
    id: z.string(),
    column: z.enum(['first', 'second']),
    wide: z.boolean().optional(),
    title: z.string(),
    detail: z.string().optional(),
    note: z.string().optional(),
    icon: z.string().optional(),
    tone: z.string().optional(),
    projectId: z.string().optional(),
    /* The project of the visitor that wrote it, or the visitor itself where it works in Chats. */
    writtenFrom: z.string().optional(),
    /* The chat that laid the card out and has yet to fill it, until when `ui` is empty. */
    pendingBy: z.string().optional(),
    ui: z.string()
});
export type StoredCard = z.infer<typeof StoredCardSchema>;

const StoredHeadingSchema = z.looseObject({ title: z.string(), from: z.string().optional(), routine: z.boolean().optional(), at: z.number().optional() });
export type StoredHeading = z.infer<typeof StoredHeadingSchema>;

/* A page as it stood before empty cards were laid over it. */
const PageBeforeSchema = z.object({
    heading: StoredHeadingSchema.nullable(),
    cards: z.array(StoredCardSchema),
    /* The one agent that wrote on the page since, which from then on is the only one this gives anything back to. */
    writtenBy: z.string().optional(),
    /* The rev of the page it belongs to. A Ruimte that does not know it carries it along while it writes the page on, after which it says nothing. */
    rev: z.number()
});
type PageBefore = Omit<z.infer<typeof PageBeforeSchema>, 'rev'>;

const StoredPageSchema = z.looseObject({
    rev: z.number().int().nonnegative(),
    updatedAt: z.number().nullable(),
    heading: StoredHeadingSchema.nullable(),
    cards: z.array(StoredCardSchema),
    /* There while a card is empty. One that does not read is left out, so it never costs the page itself. */
    before: PageBeforeSchema.optional().catch(undefined)
});
export type StoredPage = z.infer<typeof StoredPageSchema>;

const StoredDeviceSchema = z.looseObject({
    id: z.string(),
    name: z.string(),
    kind: z.string(),
    page: StoredPageSchema,
    /* The chat it last asked something in, and the empty one for its next question. */
    chat: HomeChatSchema.nullish(),
    next: HomeChatSchema.nullish()
});
export type StoredDevice = z.infer<typeof StoredDeviceSchema>;
export type ChatPlace = 'chat' | 'next';

const LeavingChatSchema = HomeChatSchema.extend({ deviceId: z.string() });
export type LeavingChat = z.infer<typeof LeavingChatSchema>;

const StoredChoiceSchema = z.object({ requestId: z.string(), result: ChatSendResultSchema });

const HomeFileSchema = z.looseObject({
    // Goes up by one on every write of any page, which takes it as its rev. One number then says for several pages at once whether they were read.
    revision: z.number().int().nonnegative(),
    /* The chats that made place for another and may still have something to do. */
    leaving: z.array(LeavingChatSchema).optional(),
    /* The last choices on cards that were sent, since the chat that had one is gone after the next question. */
    choices: z.array(StoredChoiceSchema).optional(),
    devices: z.array(StoredDeviceSchema)
});
type HomeFile = z.infer<typeof HomeFileSchema>;

export interface PageContent extends Pick<StoredPage, 'heading' | 'cards'> {
    /* Without it nothing old comes back. */
    before?: PageBefore;
}

const MAX_CHOICES = 64;

const EMPTY_PAGE: StoredPage = { rev: 0, updatedAt: null, heading: null, cards: [] };

export function isPending({ pendingBy }: StoredCard): boolean {
    return pendingBy !== undefined;
}

export function filledCards({ cards }: Pick<PageContent, 'cards'>): StoredCard[] {
    return cards.filter((card) => !isPending(card));
}

/* The card in another place. It keeps everything it says. */
export function moved(card: StoredCard, { column = card.column, wide = card.wide }: Partial<Pick<StoredCard, 'column' | 'wide'>>): StoredCard {
    return column === card.column && wide === card.wide ? card : { ...card, column, wide };
}

/* What stood before once this agent wrote on the page: nothing as soon as that makes two. */
export function writtenOver(before: PageBefore | undefined, agent: string): PageBefore | undefined {
    return before === undefined || (before.writtenBy ?? agent) !== agent ? undefined : { ...before, writtenBy: agent };
}

/*
 * The page as an agent lays it out. One without an empty card of its own is written. Any other passes on the page
 * nobody wrote over yet, or keeps the one there is as it would be without its empty cards.
 */
export function laidOut(page: PageContent, agent: string, { heading, cards }: PageContent): PageContent {
    if (!cards.some(({ pendingBy }) => pendingBy === agent)) {
        return { heading, cards, before: writtenOver(page.before, agent) };
    }

    if (page.before !== undefined && page.before.writtenBy === undefined) {
        return { heading, cards, before: page.before };
    }

    const stood = allStopped(page);

    return { heading, cards, before: { heading: stood.heading, cards: stood.cards } };
}

/*
 * The page once an agent stopped. A card it left empty goes, or says again what it said before in the place it has now,
 * since an agent asked only to move cards may lay them out and leave it at that. When nobody wrote anything and no card
 * is empty anymore, the page is the one from before, unless the same cards stand on it.
 */
export function stopped({ heading, cards: standing, before }: PageContent, agent: string): PageContent {
    const old = before !== undefined && (before.writtenBy ?? agent) === agent ? before.cards : [];

    const cards = standing.flatMap((card) => {
        if (card.pendingBy !== agent) {
            return [card];
        }

        const said = old.find(({ id }) => id === card.id);

        return said === undefined ? [] : [moved(said, { column: card.column, wide: card.wide ?? false })];
    });

    if (before === undefined || before.writtenBy !== undefined || cards.some(isPending)) {
        return { heading, cards, before };
    }

    const sameCards = cards.length === before.cards.length && cards.every(({ id }) => before.cards.some((card) => card.id === id));

    return { heading: before.heading, cards: sameCards ? cards : before.cards };
}

function allStopped(page: PageContent): PageContent {
    return [...new Set(page.cards.flatMap(({ pendingBy }) => pendingBy ?? []))].reduce(stopped, page);
}

/* The page as a start finds it: every agent stopped with the machine, and lays its cards out again if it goes on. */
function pageAtStart({ before, ...page }: StoredPage, rev: number): StoredPage {
    if (!page.cards.some(isPending)) {
        return page;
    }

    const { heading, cards } = allStopped({ ...page, before: before?.rev === page.rev ? before : undefined });

    return { ...page, rev, heading, cards };
}

function chatsOf({ id: deviceId, chat, next }: StoredDevice): LeavingChat[] {
    return [chat, next].flatMap((held) => (held == null ? [] : [{ projectId: held.projectId, chatId: held.chatId, deviceId }]));
}

/* Whether there is nothing to take over: no card, or only ones their agent has yet to fill. */
export function isEmptyPage(page: PageContent): boolean {
    return filledCards(page).length === 0;
}

/*
 * `$RUIMTE_HOME/home.json`: a page per device of the person and the chats each has. A file that does not read
 * is moved aside at the start, and nothing is written while it could not be, so no write takes the only copy along.
 */
export class HomeStore {
    private readonly file: JsonFileStore<HomeFile>;
    private readonly now: () => number;
    /* The file that would not read and is still in its place. */
    private unread: string | null = null;
    private state: HomeFile;

    constructor(path: string | undefined, now: () => number) {
        this.file = new JsonFileStore(path, HomeFileSchema, 'Home starts empty', { secret: true });
        this.now = now;

        const read = this.file.read();

        if (read === null && path !== undefined && existsSync(path)) {
            this.unread = path;
            this.setAside();
        }

        const state = read ?? { revision: 0, devices: [] };
        // A page that changes takes a new rev like any other write, so nobody writes over it on what they saw before.
        const revision = state.revision + 1;
        const devices = state.devices.map((device) => ({ ...device, page: pageAtStart(device.page, revision) }));

        this.state = { ...state, revision: devices.some(({ page }) => page.rev === revision) ? revision : state.revision, devices };
    }

    get revision(): number {
        return this.state.revision;
    }

    get leaving(): readonly LeavingChat[] {
        return this.state.leaving ?? [];
    }

    get devices(): readonly StoredDevice[] {
        return this.state.devices;
    }

    device(deviceId: string): StoredDevice | null {
        return this.state.devices.find((device) => device.id === deviceId) ?? null;
    }

    /* Gives a device another chat in these places. One that had a place and lost it leaves. */
    setChats(deviceId: string, places: Partial<Record<ChatPlace, HomeChat | null>>): void {
        const device = this.device(deviceId);

        if (device === null) {
            throw new CodedError('device-not-found', 'That device has no Home on this machine.');
        }

        const changed = { ...device, ...places };
        const kept = new Set([changed.chat?.chatId, changed.next?.chatId]);
        const lost = chatsOf(device).filter(({ chatId }) => !kept.has(chatId));

        this.commit({
            ...this.state,
            leaving: [...this.leaving.filter(({ chatId }) => !kept.has(chatId)), ...lost],
            devices: this.state.devices.map((candidate) => (candidate === device ? changed : candidate))
        });
    }

    leave(chats: readonly LeavingChat[]): void {
        this.commit({ ...this.state, leaving: [...this.leaving, ...chats] });
    }

    left(chatId: string): void {
        this.commit({ ...this.state, leaving: this.leaving.filter((chat) => chat.chatId !== chatId) });
    }

    /* What the choice under this request id was answered with. */
    choice(requestId: string): ChatSendResult | null {
        return this.state.choices?.find((choice) => choice.requestId === requestId)?.result ?? null;
    }

    keepChoice(requestId: string, result: ChatSendResult): void {
        this.commit({ ...this.state, choices: [...(this.state.choices ?? []), { requestId, result }].slice(-MAX_CHOICES) });
    }

    /* Takes in a device with an empty page, or what it is called by now; false when nothing of that is new. */
    meet({ id, name, kind }: HomeDevice): boolean {
        const known = this.device(id);

        if (known !== null && known.name === name && known.kind === kind) {
            return false;
        }

        const devices =
            known === null
                ? [...this.state.devices, { id, name, kind, page: EMPTY_PAGE }]
                : this.state.devices.map((device) => (device.id === id ? { ...device, name, kind } : device));

        this.commit({ ...this.state, devices });

        return true;
    }

    /* Writes the pages of all these devices at once, or of none. */
    write(pages: ReadonlyMap<string, PageContent>): void {
        const revision = this.state.revision + 1;
        const updatedAt = this.now();
        const devices = this.state.devices.map((device) => {
            const content = pages.get(device.id);

            if (content === undefined) {
                return device;
            }

            const { heading, cards } = content;
            const before = content.before && cards.some(isPending) ? { ...content.before, rev: revision } : undefined;

            return { ...device, page: { ...device.page, rev: revision, updatedAt, heading, cards, before } };
        });

        this.commit({ ...this.state, revision, devices });
    }

    forget(deviceId: string): boolean {
        const forgotten = this.device(deviceId);

        if (forgotten === null) {
            return false;
        }

        this.commit({
            ...this.state,
            leaving: [...this.leaving, ...chatsOf(forgotten)],
            devices: this.state.devices.filter((device) => device.id !== deviceId)
        });

        return true;
    }

    /* On disk first, so nobody is told of a page a full disk did not take. */
    private commit(next: HomeFile): void {
        if (!this.setAside()) {
            throw new CodedError('home-unreadable', 'The file of Home does not read and could not be kept aside, so nothing is written over it.');
        }

        this.file.write(next);
        this.state = next;
    }

    /* False while a file that would not read is still in its place. */
    private setAside(): boolean {
        const path = this.unread;

        if (path === null) {
            return true;
        }

        // Taken away by hand, and what stands there from now on is written here.
        if (!existsSync(path)) {
            this.unread = null;

            return true;
        }

        const aside = path.replace(/(\.json)?$/, `-unreadable-${this.now()}.json`);

        try {
            renameSync(path, aside);
            this.unread = null;
            console.warn(`Kept the file of Home that would not read as ${aside}`);
        } catch (e) {
            console.warn('The file of Home that would not read could not be moved aside:', errorText(e));
        }

        return this.unread === null;
    }
}
