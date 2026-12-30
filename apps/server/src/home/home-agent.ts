import { ToolRefusal, field } from '@adecore/agents/context';
import { HOME_MAX_CARDS } from '@ruimte/contracts';
import { reachableLines, SETTING_LINE, type ReachableProject } from '../agent-calls/reach.ts';
import { errorText } from '../error-text.ts';
import { pickedItems, type FeedItem, type Feeds } from './feeds.ts';
import { feedsOf, problemsOf } from './home-cards.ts';
import type { HomeRole } from './home-chat.ts';
import { filledCards, isPending, type HomeStore, type PageContent, type StoredCard, type StoredDevice, type StoredHeading } from './home-store.ts';
import type { Home } from './home.ts';

/* A card of a layout: the head of one to fill, or the id of one that stands and keeps what it says, with its new place if it moves. */
export type HomeCardPlace = CardMove | CardHead;

type CardMove = Pick<StoredCard, 'id' | 'wide'> & Partial<Pick<StoredCard, 'column'>>;

type CardHead = Pick<StoredCard, 'id' | 'column' | 'wide' | 'title' | 'detail' | 'note' | 'icon' | 'tone' | 'projectId'>;

export interface HomeLayoutInput {
    devices?: readonly string[];
    revision: number;
    /* Absent keeps the heading there is, and an empty one takes it off. */
    heading?: string;
    cards: readonly HomeCardPlace[];
}

/* What a card says, and what its head says instead of what the layout gave it. */
export interface HomeFillInput {
    devices?: readonly string[];
    /* The same as for a layout. */
    heading?: string;
    id: string;
    body: Pick<StoredCard, 'ui'> & Partial<Pick<StoredCard, 'title' | 'detail' | 'note' | 'icon' | 'tone'>>;
}

export interface HomeCardChange {
    devices?: readonly string[];
    revision?: number;
    /* Put on in place of the card of the same id, else before `before` or at the end. */
    card?: StoredCard;
    before?: string;
    /* The id of a card to take off. */
    remove?: string;
}

export interface HomeWritten {
    revision: number;
    /* The cards the caller laid out on these devices and has yet to fill. */
    pending: string[];
    devices: { id: string; name: string }[];
    warnings: string[];
}

/* An agent the person asked for something on Home elsewhere; `projectId` is null for one in Chats, which is no project. */
export interface HomeVisitor {
    projectId: string | null;
}

interface HomeAgentDeps {
    store: HomeStore;
    home: Pick<Home, 'write'>;
    roleOf(chatId: string): HomeRole | null;
    /* Null for an agent that has no business here, such as one another machine started. */
    visitor(chatId: string): HomeVisitor | null;
    /* The device a chat of Home works for. */
    deviceOf(chatId: string): string | null;
    /* The title of the routine a chat is a run of. */
    routineTitle(chatId: string): string | null;
    openProjects(): Promise<ReachableProject[]>;
    reachable(): boolean;
    feeds: Pick<Feeds, 'read'>;
    now(): number;
}

function deviceLines(devices: readonly StoredDevice[]): string[] {
    return devices.map(({ id, name, kind }) => `device\t${id}\t${kind}\t${field(name)}`);
}

function isPlaced(card: HomeCardPlace): card is CardHead {
    return 'title' in card;
}

/* The card in another place. It keeps everything it says. */
function moved(card: StoredCard, { column = card.column, wide = card.wide }: Pick<CardMove, 'column' | 'wide'>): StoredCard {
    return column === card.column && wide === card.wide ? card : { ...card, column, wide };
}

/* A site that wrote nothing for so long most likely moved its feed. */
const OLD_FEED_MS = 60 * 24 * 60 * 60_000;

/* Whether two cards say the same, wherever they stand. */
function saysSame(card: StoredCard, other: StoredCard): boolean {
    return card.title === other.title && card.ui === other.ui && card.pendingBy === other.pendingBy;
}

function feedWarnings({ url, only, without }: ReturnType<typeof feedsOf>[number], items: readonly FeedItem[]): string[] {
    const categories = [...new Set(items.flatMap(({ category }) => category ?? []))].slice(0, 20).join('; ');
    const kept = pickedItems(items, { only, without }).length;
    const idle = without.length > 0 && pickedItems(items, { only: [], without }).length === items.length;

    return [
        ...(items.length > 0 && kept === 0 ? [`only and without leave no item of ${url}; its categories are: ${categories}`] : []),
        ...(idle ? [`without takes no item out of ${url}; its categories are: ${categories}`] : [])
    ];
}

/* A page before a chat laid it out, and the cards that stood there once it had. */
interface LaidOver {
    page: PageContent;
    laid: ReadonlySet<string>;
}

type MakeHeading = (title: string) => StoredHeading;

function headingOf(device: StoredDevice, title: string | undefined, make: MakeHeading): StoredHeading | null {
    return title === undefined ? device.page.heading : title === '' ? null : make(title);
}

function unknownCard(id: string, device: StoredDevice, say: string): ToolRefusal {
    return new ToolRefusal(
        'unknown-card',
        `No card ${id} stands on ${device.name}${say}`,
        device.page.cards.map((card) => `card\t${card.id}`)
    );
}

/* The pages of Home as an agent reads and writes them: its own words, and never anything a card read. */
export class HomeAgent {
    private readonly deps: HomeAgentDeps;
    /* The pages as they stood before each chat laid them out, by device, until its turn ends. */
    private readonly before = new Map<string, Map<string, LaidOver>>();

    /* The feeds without anything new each chat was told of, until its turn ends. */
    private readonly toldOld = new Map<string, Set<string>>();

    constructor(deps: HomeAgentDeps) {
        this.deps = deps;
    }

    roleOf(chatId: string): HomeRole | null {
        return this.deps.roleOf(chatId);
    }

    /* Whether an agent gets the tools through `tool_list`, since its session does not list them. */
    visits(chatId: string): boolean {
        return this.deps.roleOf(chatId) === null && this.deps.visitor(chatId) !== null;
    }

    /*
     * Every device, and the page of the one named or asked from; no page for a caller that has neither. A page may
     * tell about any project, so while agents may not reach those, an agent of one reads only the cards written there.
     */
    read(caller: string, wanted: string | undefined) {
        const { visitor } = this.admit(caller);
        const { store } = this.deps;
        const all = visitor === null || this.deps.reachable();
        const here = this.promptDevice(caller);
        const device = wanted === undefined ? store.device(here ?? '') : this.named([wanted])[0]!;

        return {
            revision: store.revision,
            ...(visitor === null || visitor.projectId === null ? {} : { ownProject: visitor.projectId }),
            devices: store.devices.map(({ id, name, kind, page }) => ({
                id,
                name,
                kind,
                cards: page.cards.length,
                written: page.updatedAt === null ? null : new Date(page.updatedAt).toISOString(),
                ...(id === here ? { askedFrom: true } : {})
            })),
            page:
                device === null
                    ? null
                    : {
                          device: device.id,
                          heading: all ? (device.page.heading?.title ?? null) : null,
                          cards: device.page.cards.map((stored) => {
                              const { projectId, writtenFrom: _writtenFrom, pendingBy, ui, ...card } = stored;

                              return this.mayRead(caller, visitor, stored)
                                  ? {
                                        ...card,
                                        ...(projectId === undefined ? {} : { project: projectId }),
                                        ...(pendingBy === undefined ? { ui } : { pending: true })
                                    }
                                  : { id: card.id, column: card.column, ...(card.wide === undefined ? {} : { wide: card.wide }), hidden: true };
                          }),
                          ...(all ? {} : { note: 'The heading and the cards marked hidden were not written from your project, so you cannot read them' })
                      }
        };
    }

    /*
     * Sets which cards stand where. A card with a head stands empty until `fill`, one without a title keeps what it says
     * and moves to the place given with its id, and one left out goes.
     */
    async layout(caller: string, { devices, revision, heading, cards }: HomeLayoutInput): Promise<HomeWritten> {
        const placed = new Map(cards.filter(isPlaced).map((card) => [card.id, this.signed(caller, { ...card, ui: '', pendingBy: caller })]));
        const twice = cards.find(({ id }, index) => cards.findIndex((card) => card.id === id) !== index);

        if (twice !== undefined) {
            throw new ToolRefusal('bad-arguments', `cards names ${twice.id} twice`);
        }

        const stood = new Map<string, PageContent>();

        const written = await this.change(caller, devices, revision, (device, make) => {
            const next = cards.map((place) => {
                const { id } = place;
                const laid = placed.get(id);

                if (laid !== undefined) {
                    return laid;
                }

                const card = device.page.cards.find((candidate) => candidate.id === id);

                if (card === undefined) {
                    throw unknownCard(id, device, ', so it needs its column and title');
                }

                return moved(card, place);
            });

            // A page this chat laid out and has yet to fill is no page to give back; the one before it is.
            if (!device.page.cards.some((card) => card.pendingBy === caller)) {
                stood.set(device.id, { heading: device.page.heading, cards: filledCards(device.page) });
            }

            return { heading: headingOf(device, heading, make), cards: next };
        });

        const laid = new Set(cards.map(({ id }) => id));
        const before = new Map(this.before.get(caller));

        for (const { id } of written.devices) {
            const page = stood.get(id) ?? before.get(id)?.page;

            if (page !== undefined) {
                before.set(id, { page, laid });
            }
        }

        this.before.set(caller, before);

        return written;
    }

    /* Writes what one card says, in the place it has on each page. */
    async fill(caller: string, { devices, heading, id, body }: HomeFillInput): Promise<HomeWritten> {
        const { visitor } = this.admit(caller);
        const seen = new Map(this.deps.store.devices.map((device) => [device.id, device.page.cards.find((card) => card.id === id)]));
        const old = await this.requireFeeds(caller, { id, column: 'first', title: id, ui: body.ui });

        const written = await this.change(caller, devices, undefined, (device, make) => {
            const card = device.page.cards.find((candidate) => candidate.id === id);

            if (card === undefined) {
                throw unknownCard(id, device, '; give it a place with home_layout, or put it on whole with home_card');
            }

            // Filling keeps the head, which would tell a visitor about a card it may not read.
            if (card.pendingBy !== caller && !this.mayRead(caller, visitor, card)) {
                throw new ToolRefusal('card-hidden', `Card ${id} was not written from your project, so it is not yours to change`);
            }

            const asked = seen.get(device.id);

            // Reading a feed takes a while, in which another agent may have written the card.
            if (card.pendingBy !== caller && (asked === undefined || !saysSame(asked, card))) {
                throw new ToolRefusal('rev-conflict', `Card ${id} on ${device.name} was written meanwhile; read it again with home_read`);
            }

            const { pendingBy: _pendingBy, writtenFrom: _writtenFrom, ...head } = card;
            const filled = this.signed(caller, { ...head, ...body });

            return { heading: headingOf(device, heading, make), cards: device.page.cards.map((candidate) => (candidate === card ? filled : candidate)) };
        });

        return { ...written, warnings: [...old, ...written.warnings] };
    }

    async put(caller: string, { devices, revision, card: given, before, remove }: HomeCardChange): Promise<HomeWritten> {
        const card = given === undefined ? undefined : this.signed(caller, given);
        const old = card === undefined ? [] : await this.requireFeeds(caller, card);

        const written = await this.change(caller, devices, revision, (device) => {
            const { heading, cards } = device.page;

            if (card !== undefined) {
                return { heading, cards: withCard(cards, card, before) };
            }

            if (!cards.some((candidate) => candidate.id === remove)) {
                throw unknownCard(String(remove), device, '');
            }

            return { heading, cards: cards.filter((candidate) => candidate.id !== remove) };
        });

        return { ...written, warnings: [...old, ...written.warnings] };
    }

    /*
     * The turn of a chat ended, so nobody fills what it left empty. Such a card goes, or says again what it said before
     * the turn, in the place it has now, since an agent asked only to move cards may lay them out and leave it at that.
     * A page on which nothing was filled is again the one from before, unless the same cards stand on it, and without
     * the cards somebody took off meanwhile.
     */
    settle(caller: string): void {
        const { store, home } = this.deps;
        const before = this.before.get(caller);
        this.before.delete(caller);
        this.toldOld.delete(caller);

        if (!store.devices.some(({ page }) => page.cards.some((card) => card.pendingBy === caller))) {
            return;
        }

        const pages = store.devices
            .filter(({ page }) => page.cards.some((card) => card.pendingBy === caller))
            .map(({ id, page }): [string, PageContent] => {
                const over = before?.get(id);
                const stands = new Set(page.cards.map((card) => card.id));
                const stood = over && { ...over.page, cards: over.page.cards.filter((card) => stands.has(card.id) || !over.laid.has(card.id)) };

                // A card that stayed as it was fills nothing either, or a card would go for one that never came.
                const nothingFilled = page.cards.every(
                    (card) =>
                        card.pendingBy === caller ||
                        stood?.cards.some(({ id: other, title, ui }) => other === card.id && title === card.title && ui === card.ui)
                );

                const cards = page.cards.flatMap((card) => {
                    if (card.pendingBy !== caller) {
                        return [card];
                    }

                    const old = stood?.cards.find((candidate) => candidate.id === card.id);

                    return old === undefined ? [] : [moved(old, { column: card.column, wide: card.wide ?? false })];
                });

                if (stood !== undefined && nothingFilled) {
                    const sameCards = cards.length === page.cards.length && cards.length === stood.cards.length;

                    return [id, sameCards ? { heading: stood.heading, cards } : stood];
                }

                return [id, { heading: page.heading, cards }];
            });

        home.write(new Map(pages));
    }

    /* While agents may not reach the other projects, an agent of one reads only the cards written there, and one in Chats its own. */
    private mayRead(caller: string, visitor: HomeVisitor | null, { writtenFrom }: StoredCard): boolean {
        return visitor === null || this.deps.reachable() || writtenFrom === (visitor.projectId ?? caller);
    }

    private admit(caller: string): { role: HomeRole | null; visitor: HomeVisitor | null } {
        const role = this.deps.roleOf(caller);
        const visitor = role === null ? this.deps.visitor(caller) : null;

        if (role === null && visitor === null) {
            throw new ToolRefusal('not-home', 'You do not work for the person of this machine, so its Home is not yours to read or write');
        }

        return { role, visitor };
    }

    /*
     * Reads the feeds of a card before it is written, so an agent that guessed an address hears it now and a person
     * never gets a card that cannot show a thing. A feed its site seems to have left is refused once, since
     * agents pass over a warning, and taken when the agent sends it again. Answers a warning for words that pick nothing
     * out of a feed, with the categories there are, and nothing else of what it read.
     */
    private async requireFeeds(caller: string, card: StoredCard): Promise<string[]> {
        const feeds = feedsOf(card);
        const read = await Promise.allSettled(feeds.map(({ url }) => this.deps.feeds.read(url)));
        const failed = read.flatMap((answer, index) =>
            answer.status === 'rejected' ? [`feed\t${field(feeds[index]!.url)}\t${field(errorText(answer.reason))}`] : []
        );

        if (failed.length > 0) {
            throw new ToolRefusal('feed-failed', 'Nothing was written, since a feed of the card cannot be read; look up its right address', failed);
        }

        const told = this.toldOld.get(caller) ?? new Set();

        const left = read.flatMap((answer, index) => {
            const { url } = feeds[index]!;
            const newest = answer.status === 'fulfilled' ? (answer.value[0]?.at ?? null) : null;

            return newest !== null && this.deps.now() - Date.parse(newest) > OLD_FEED_MS && !told.has(url) ? [{ url, newest: newest.slice(0, 10) }] : [];
        });

        if (left.length > 0) {
            this.toldOld.set(caller, new Set([...told, ...left.map(({ url }) => url)]));

            throw new ToolRefusal(
                'feed-old',
                'Nothing was written, since a site seems to have left this feed; look up the feed it keeps up now, or send the same call again when there is none',
                left.map(({ url, newest }) => `feed\t${field(url)}\tnewest item ${newest}`)
            );
        }

        return feeds.flatMap((feed, index) => {
            const answer = read[index]!;

            return answer.status === 'fulfilled' ? feedWarnings(feed, answer.value).map((warning) => `${card.id}\t${field(warning)}`) : [];
        });
    }

    private signed(caller: string, card: StoredCard): StoredCard {
        const { visitor } = this.admit(caller);

        return visitor === null ? card : { ...card, writtenFrom: visitor.projectId ?? caller };
    }

    private promptDevice(caller: string): string | null {
        return this.deps.roleOf(caller) === 'chat' ? this.deps.deviceOf(caller) : null;
    }

    /*
     * Writes the pages of the devices a call means, in one write. Everything that waits comes first, so the pages
     * `next` sees are the ones it writes over.
     */
    private async change(
        caller: string,
        wanted: readonly string[] | undefined,
        revision: number | undefined,
        next: (device: StoredDevice, heading: MakeHeading) => PageContent
    ): Promise<HomeWritten> {
        const { store, home } = this.deps;
        const { role } = this.admit(caller);
        const from = role === 'routine' ? this.deps.routineTitle(caller) : null;
        const here = this.promptDevice(caller);
        const open = await this.deps.openProjects();
        this.admit(caller);
        const devices = this.named(wanted ?? (here === null ? undefined : [here]));

        for (const { page, name } of devices) {
            if (revision !== undefined && page.rev > revision) {
                throw new ToolRefusal('rev-conflict', `The Home of ${name} was written since revision ${revision}; read it again with home_read`);
            }
        }

        const at = this.deps.now();

        const pages = new Map(
            devices.map((device) => [
                device.id,
                next(device, (title) => ({ title, at, ...(role === 'routine' ? { ...(from === null ? {} : { from }), routine: true } : {}) }))
            ])
        );

        for (const { cards } of pages.values()) {
            if (cards.length > HOME_MAX_CARDS) {
                throw new ToolRefusal('too-many-cards', `A Home holds at most ${HOME_MAX_CARDS} cards`);
            }
        }

        const standing = devices.flatMap(({ page }) => page.cards);
        const cards = [...pages.values()].flatMap((page) => page.cards);
        // One that only moved is not checked again: its project may have closed since, and the caller may not know which that is.
        const isKept = (card: StoredCard): boolean =>
            standing.some((other) => other.id === card.id && other.projectId === card.projectId && saysSame(other, card));
        const warnings = this.checked([...new Set(cards.filter((card) => !isKept(card)))], open);
        home.write(pages);

        return {
            revision: store.revision,
            pending: [...new Set(cards.filter((card) => isPending(card) && card.pendingBy === caller).map(({ id }) => id))],
            devices: devices.map(({ id, name }) => ({ id, name })),
            warnings
        };
    }

    /* Refuses a card that names a project out of reach or whose markup does not compile, and answers the warnings of the rest. */
    private checked(cards: readonly StoredCard[], open: readonly ReachableProject[]): string[] {
        const warnings: string[] = [];
        const errors: string[] = [];

        for (const card of cards) {
            // The projects are named only to an agent that may know them.
            if (card.projectId !== undefined && !open.some((project) => project.projectId === card.projectId)) {
                throw new ToolRefusal(
                    'project-not-open',
                    `card ${card.id} names project ${card.projectId}, which is no project open on this machine`,
                    this.deps.reachable() ? reachableLines(open) : [SETTING_LINE]
                );
            }

            const problems = problemsOf(card);
            errors.push(...problems.errors.map((problem) => `error\t${card.id}\t${field(problem)}`));
            warnings.push(...problems.warnings.map((problem) => `${card.id}\t${field(problem)}`));
        }

        if (errors.length > 0) {
            throw new ToolRefusal('bad-ui', 'Nothing was written, since the ui of a card does not compile', [...new Set(errors)]);
        }

        // A card filled on several devices is checked once for each.
        return [...new Set(warnings)];
    }

    /* The devices a call means, each by its id or by a kind that says which one. */
    private named(wanted: readonly string[] | undefined): StoredDevice[] {
        const { devices } = this.deps.store;

        if (devices.length === 0) {
            throw new ToolRefusal('no-devices', 'No device of the person opened Home yet, so there is no page to work on');
        }

        if (wanted === undefined) {
            throw new ToolRefusal('device-required', 'This call has no device it was asked from; name one or more in devices', deviceLines(devices));
        }

        const byId = new Set(wanted.filter((name) => devices.some((device) => device.id === name)));
        const found = new Map<string, StoredDevice>();

        for (const name of wanted) {
            const matches = devices.filter((device) => (byId.has(name) ? device.id === name : device.kind === name));

            if (matches.length === 0) {
                throw new ToolRefusal('unknown-device', `${name} is no device with a Home here`, deviceLines(devices));
            }

            if (matches.length > 1 && !matches.every((device) => byId.has(device.id))) {
                throw new ToolRefusal('several-devices', `${name} is the kind of several devices; name each one you mean by id`, deviceLines(matches));
            }

            for (const device of matches) {
                found.set(device.id, device);
            }
        }

        return [...found.values()];
    }
}

function withCard(cards: readonly StoredCard[], card: StoredCard, before: string | undefined): StoredCard[] {
    if (before === undefined) {
        return cards.some((candidate) => candidate.id === card.id) ? cards.map((candidate) => (candidate.id === card.id ? card : candidate)) : [...cards, card];
    }

    const others = cards.filter((candidate) => candidate.id !== card.id);
    const place = others.findIndex((candidate) => candidate.id === before);

    // Another device may have the card elsewhere or not at all, which is no reason to leave this one out.
    return place === -1 ? [...others, card] : others.toSpliced(place, 0, card);
}
