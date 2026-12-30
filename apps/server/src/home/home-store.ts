import { existsSync, renameSync } from 'node:fs';
import { CodedError } from '@adecore/agents';
import { ChatSendResultSchema, HomeChatSchema, type ChatSendResult, type HomeChat, type HomeDevice } from '@ruimte/contracts';
import { z } from 'zod';
import { errorText } from '../error-text.ts';
import { JsonFileStore } from '../json-file-store.ts';

/* A card as an agent wrote it. `ui` is its markup, which is compiled again for the wire and never sent as it is. */
const WrittenCardSchema = z.looseObject({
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
    ui: z.string()
});

const StoredCardSchema = WrittenCardSchema.extend({
    /* The chat that laid the card out and has yet to fill it, until when `ui` is empty. */
    pendingBy: z.string().optional(),
    /* The card this empty one stands in for, which comes back when nobody fills it. */
    was: WrittenCardSchema.optional().catch(undefined)
});
export type StoredCard = z.infer<typeof StoredCardSchema>;

const StoredHeadingSchema = z.looseObject({ title: z.string(), from: z.string().optional(), routine: z.boolean().optional(), at: z.number().optional() });
export type StoredHeading = z.infer<typeof StoredHeadingSchema>;

/* What the layout of an agent did to a page beside its empty cards, undone when it stops before it wrote any. */
const UnfinishedLayoutSchema = z.object({
    by: z.string(),
    /* The cards it left out, each with the place it had. */
    dropped: z.array(z.object({ at: z.number(), card: WrittenCardSchema })),
    heading: z.object({ from: StoredHeadingSchema.nullable(), to: StoredHeadingSchema.nullable() })
});
type UnfinishedLayout = z.infer<typeof UnfinishedLayoutSchema>;

const StoredPageSchema = z.looseObject({
    rev: z.number().int().nonnegative(),
    updatedAt: z.number().nullable(),
    heading: StoredHeadingSchema.nullable(),
    cards: z.array(StoredCardSchema),
    /*
     * A Ruimte that does not know this carries it along while it writes the page on, so it counts only with the rev of the
     * page. One that does not read is left out, so it never costs the page itself.
     */
    unfinished: z
        .object({ rev: z.number(), layouts: z.array(UnfinishedLayoutSchema) })
        .optional()
        .catch(undefined)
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
    /* One per agent. Without it every layout is as it should stay. */
    layouts?: readonly UnfinishedLayout[];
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

export function contentOf({ heading, cards, unfinished }: StoredPage): PageContent {
    return { heading, cards, layouts: unfinished?.layouts ?? [] };
}

/* The layouts that are still to be undone once this agent wrote something. */
export function layoutsBeside(layouts: PageContent['layouts'], agent: string): UnfinishedLayout[] {
    return (layouts ?? []).filter(({ by }) => by !== agent);
}

/* The layouts once somebody wrote or took off this card, which none of them gives back from then on. */
export function layoutsWithout(layouts: PageContent['layouts'], cardId: string): UnfinishedLayout[] {
    return (layouts ?? []).map((layout) => ({ ...layout, dropped: layout.dropped.filter(({ card }) => card.id !== cardId) }));
}

/* What a card says, or said before it was laid out empty. */
function writtenCard(card: StoredCard): StoredCard | undefined {
    return isPending(card) ? card.was : card;
}

/* The page as an agent lays it out. A layout without an empty card of its own is finished, and nothing undoes it. */
export function laidOut({ heading: stood, cards: standing, layouts = [] }: PageContent, agent: string, { heading, cards }: PageContent): PageContent {
    const others = layoutsBeside(layouts, agent);

    if (!cards.some(({ pendingBy }) => pendingBy === agent)) {
        return { heading, cards, layouts: others };
    }

    const earlier = layouts.find(({ by }) => by === agent);
    const dropped = layouts.flatMap((layout) => layout.dropped);

    const written = (id: string): StoredCard | undefined => {
        const card = standing.find((candidate) => candidate.id === id);

        return (card && writtenCard(card)) ?? dropped.find((left) => left.card.id === id)?.card;
    };

    const isLeftOut = (id: string): boolean => !cards.some((card) => card.id === id);

    const leftOut = standing.flatMap((card, at) => {
        const said = writtenCard(card);

        return said !== undefined && isLeftOut(card.id) ? [{ at, card: said }] : [];
    });

    const layout: UnfinishedLayout = {
        by: agent,
        dropped: [...(earlier?.dropped ?? []).filter(({ card }) => isLeftOut(card.id)), ...leftOut],
        heading: { from: earlier !== undefined && Bun.deepEquals(earlier.heading.to, stood) ? earlier.heading.from : stood, to: heading }
    };

    return {
        heading,
        cards: cards.map((card) => (card.pendingBy === agent ? { ...card, was: written(card.id) } : card)),
        layouts: [...others, layout]
    };
}

/*
 * The page once an agent stopped. A card it left empty goes, or says again what it said before in the place it has now,
 * since an agent asked only to move cards may lay them out and leave it at that. When it wrote nothing at all, the cards
 * it left out come back as well, and so does the heading unless somebody else wrote another.
 */
export function stopped({ heading, cards: standing, layouts = [] }: PageContent, agent: string): PageContent {
    const layout = layouts.find(({ by }) => by === agent);

    const cards = standing.flatMap((card) => {
        if (card.pendingBy !== agent) {
            return [card];
        }

        return card.was === undefined ? [] : [moved(card.was, { column: card.column, wide: card.wide ?? false })];
    });

    for (const { at, card } of layout?.dropped ?? []) {
        if (!cards.some(({ id }) => id === card.id)) {
            cards.splice(at, 0, card);
        }
    }

    const before = (title: StoredHeading | null): StoredHeading | null =>
        layout !== undefined && Bun.deepEquals(title, layout.heading.to) ? layout.heading.from : title;

    return {
        heading: before(heading),
        cards,
        // Another agent may have laid its page over this one, and must not bring back what was just undone.
        layouts: layoutsBeside(layouts, agent).map((other) => ({ ...other, heading: { ...other.heading, from: before(other.heading.from) } }))
    };
}

/* Every agent that has something unfinished on the page. */
export function agentsAt({ cards, layouts = [] }: PageContent): Set<string> {
    return new Set([...layouts.map(({ by }) => by), ...cards.flatMap(({ pendingBy }) => pendingBy ?? [])]);
}

/* The page once every agent stopped with the machine; whoever goes on lays its cards out again. */
function pageAtStart({ unfinished, ...page }: StoredPage, rev: number): StoredPage {
    const content = contentOf(unfinished?.rev === page.rev ? { ...page, unfinished } : page);
    const agents = [...agentsAt(content)];

    if (agents.length === 0) {
        return page;
    }

    const { heading, cards } = agents.reduce(stopped, content);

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

            const { heading, cards, layouts = [] } = content;
            const unfinished = layouts.length === 0 ? undefined : { rev: revision, layouts: [...layouts] };

            return { ...device, page: { ...device.page, rev: revision, updatedAt, heading, cards, unfinished } };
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
