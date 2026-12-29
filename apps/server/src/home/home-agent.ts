import { ToolRefusal, field } from '@adecore/agents/context';
import { HOME_MAX_CARDS } from '@ruimte/contracts';
import { reachableLines, SETTING_LINE, type ReachableProject } from '../agent-calls/reach.ts';
import { problemsOf } from './home-cards.ts';
import type { HomeRole } from './home-chat.ts';
import { filledCards, isPending, type HomeStore, type PageContent, type StoredCard, type StoredDevice, type StoredHeading } from './home-store.ts';
import type { Home } from './home.ts';

/* A card of a layout: the head of one to fill, or only the id of one that stands and stays as it is. */
export type HomeCardPlace = { id: string } | CardHead;

type CardHead = Pick<StoredCard, 'id' | 'column' | 'wide' | 'title' | 'detail' | 'note' | 'icon' | 'tone' | 'projectId'>;

export interface HomeLayoutInput {
    devices?: readonly string[];
    revision?: number;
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
    /* The device the running prompt of the Home chat came from. */
    promptDevice(): string | null;
    /* The title of the routine a chat is a run of. */
    routineTitle(chatId: string): string | null;
    openProjects(): Promise<ReachableProject[]>;
    reachable(): boolean;
    now(): number;
}

function deviceLines(devices: readonly StoredDevice[]): string[] {
    return devices.map(({ id, name, kind }) => `device\t${id}\t${kind}\t${field(name)}`);
}

function isPlaced(card: HomeCardPlace): card is CardHead {
    return 'title' in card;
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
    private readonly before = new Map<string, Map<string, PageContent>>();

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

                              return this.mayRead(visitor, stored)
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
     * Sets which cards stand where. A card with a head stands empty until `fill`, one with only its id stays as it is,
     * and one left out goes.
     */
    async layout(caller: string, { devices, revision, heading, cards }: HomeLayoutInput): Promise<HomeWritten> {
        const placed = new Map(cards.filter(isPlaced).map((card) => [card.id, this.signed(caller, { ...card, ui: '', pendingBy: caller })]));
        const twice = cards.find(({ id }, index) => cards.findIndex((card) => card.id === id) !== index);

        if (twice !== undefined) {
            throw new ToolRefusal('bad-arguments', `cards names ${twice.id} twice`);
        }

        const stood = new Map<string, PageContent>();

        const written = await this.change(caller, devices, revision, (device, make) => {
            const next = cards.map(({ id }) => {
                const card = placed.get(id) ?? device.page.cards.find((candidate) => candidate.id === id);

                if (card === undefined) {
                    throw unknownCard(id, device, ', so it needs its column and title');
                }

                return card;
            });

            // A page this chat laid out and has yet to fill is no page to give back; the one before it is.
            if (!device.page.cards.some((card) => card.pendingBy === caller)) {
                stood.set(device.id, { heading: device.page.heading, cards: filledCards(device.page) });
            }

            return { heading: headingOf(device, heading, make), cards: next };
        });

        this.before.set(caller, new Map([...(this.before.get(caller) ?? []), ...stood]));

        return written;
    }

    /* Writes what one card says, in the place it has on each page. */
    async fill(caller: string, { devices, heading, id, body }: HomeFillInput): Promise<HomeWritten> {
        const { visitor } = this.admit(caller);

        return await this.change(caller, devices, undefined, (device, make) => {
            const card = device.page.cards.find((candidate) => candidate.id === id);

            if (card === undefined) {
                throw unknownCard(id, device, '; give it a place with home_layout, or put it on whole with home_card');
            }

            // Filling keeps the head, which would tell a visitor about a card it may not read.
            if (card.pendingBy !== caller && !this.mayRead(visitor, card)) {
                throw new ToolRefusal('card-hidden', `Card ${id} was not written from your project, so it is not yours to change`);
            }

            const { pendingBy: _pendingBy, ...head } = card;
            const filled = this.signed(caller, { ...head, ...body });

            return { heading: headingOf(device, heading, make), cards: device.page.cards.map((candidate) => (candidate === card ? filled : candidate)) };
        });
    }

    async put(caller: string, { devices, revision, card: given, before, remove }: HomeCardChange): Promise<HomeWritten> {
        const card = given === undefined ? undefined : this.signed(caller, given);

        return await this.change(caller, devices, revision, (device) => {
            const { heading, cards } = device.page;

            if (card !== undefined) {
                return { heading, cards: withCard(cards, card, before) };
            }

            if (!cards.some((candidate) => candidate.id === remove)) {
                throw unknownCard(String(remove), device, '');
            }

            return { heading, cards: cards.filter((candidate) => candidate.id !== remove) };
        });
    }

    /*
     * The turn of a chat ended, so nobody fills what it left empty. Such a card goes, or says again what it said before
     * the turn. A page on which nothing was filled is again the one from before.
     */
    settle(caller: string): void {
        const { store, home } = this.deps;
        const before = this.before.get(caller);
        this.before.delete(caller);

        if (!store.devices.some(({ page }) => page.cards.some((card) => card.pendingBy === caller))) {
            return;
        }

        const pages = store.devices
            .filter(({ page }) => page.cards.some((card) => card.pendingBy === caller))
            .map(({ id, page }): [string, PageContent] => {
                const stood = before?.get(id);

                if (stood !== undefined && page.cards.every((card) => card.pendingBy === caller)) {
                    return [id, stood];
                }

                const cards = page.cards.flatMap((card) => (card.pendingBy === caller ? (stood?.cards.filter((old) => old.id === card.id) ?? []) : [card]));

                return [id, { heading: page.heading, cards }];
            });

        home.write(new Map(pages));
    }

    /* While agents may not reach the other projects, an agent of one reads only the cards written there. */
    private mayRead(visitor: HomeVisitor | null, { writtenFrom }: StoredCard): boolean {
        return visitor === null || this.deps.reachable() || (writtenFrom !== undefined && writtenFrom === visitor.projectId);
    }

    private admit(caller: string): { role: HomeRole | null; visitor: HomeVisitor | null } {
        const role = this.deps.roleOf(caller);
        const visitor = role === null ? this.deps.visitor(caller) : null;

        if (role === null && visitor === null) {
            throw new ToolRefusal('not-home', 'You do not work for the person of this machine, so its Home is not yours to read or write');
        }

        return { role, visitor };
    }

    private signed(caller: string, card: StoredCard): StoredCard {
        const projectId = this.admit(caller).visitor?.projectId ?? null;

        return projectId === null ? card : { ...card, writtenFrom: projectId };
    }

    private promptDevice(caller: string): string | null {
        return this.deps.roleOf(caller) === 'chat' ? this.deps.promptDevice() : null;
    }

    /*
     * Writes the pages of the devices a call means, in one write. Everything that waits comes first, so the pages
     * `next` sees are the ones it writes over. Only the device the call was asked from is settled before that, since a
     * message from another device may join the turn meanwhile.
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

        const standing = new Set(devices.flatMap(({ page }) => page.cards));
        const cards = [...pages.values()].flatMap((page) => page.cards);
        const warnings = this.checked([...new Set(cards.filter((card) => !standing.has(card)))], open);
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
