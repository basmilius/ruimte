import { ToolRefusal, field } from '@adecore/agents/context';
import { HOME_MAX_CARDS } from '@ruimte/contracts';
import { reachableLines, SETTING_LINE, type ReachableProject } from '../agent-calls/reach.ts';
import { problemsOf } from './home-cards.ts';
import type { HomeRole } from './home-chat.ts';
import type { HomeStore, PageContent, StoredCard, StoredDevice, StoredHeading } from './home-store.ts';
import type { Home } from './home.ts';

/* A card as a tool takes it: a whole one, or only the id of one that stands and stays as it is. */
export type HomeCardInput = { id: string } | StoredCard;

export interface HomePageInput {
    devices?: readonly string[];
    revision?: number;
    /* Absent keeps the heading there is, and an empty one takes it off. */
    heading?: string;
    cards: readonly HomeCardInput[];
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
    devices: { id: string; name: string }[];
    warnings: string[];
}

interface HomeAgentDeps {
    store: HomeStore;
    home: Pick<Home, 'write'>;
    roleOf(chatId: string): HomeRole | null;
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

function isWhole(card: HomeCardInput): card is StoredCard {
    return 'ui' in card;
}

/* The pages of Home as an agent reads and writes them: its own words, and never anything a card read. */
export class HomeAgent {
    private readonly deps: HomeAgentDeps;

    constructor(deps: HomeAgentDeps) {
        this.deps = deps;
    }

    roleOf(chatId: string): HomeRole | null {
        return this.deps.roleOf(chatId);
    }

    /* Every device, and the page of the one named or asked from; no page for a routine that names none. */
    read(caller: string, wanted: string | undefined) {
        this.admit(caller);
        const { store } = this.deps;
        const here = this.promptDevice(caller);
        const device = wanted === undefined ? store.device(here ?? '') : this.named([wanted])[0]!;

        return {
            revision: store.revision,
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
                          heading: device.page.heading?.title ?? null,
                          cards: device.page.cards.map(({ projectId, ui, ...card }) => ({
                              ...card,
                              ...(projectId === undefined ? {} : { project: projectId }),
                              ui
                          }))
                      }
        };
    }

    async write(caller: string, { devices, revision, heading, cards }: HomePageInput): Promise<HomeWritten> {
        return await this.change(caller, devices, revision, cards.filter(isWhole), (device, newHeading) => {
            const standing = new Map(device.page.cards.map((card) => [card.id, card]));
            const ids = new Set<string>();

            const next = cards.map((card) => {
                if (ids.has(card.id)) {
                    throw new ToolRefusal('bad-arguments', `cards names ${card.id} twice`);
                }

                ids.add(card.id);
                const kept = isWhole(card) ? card : standing.get(card.id);

                if (kept === undefined) {
                    throw new ToolRefusal(
                        'unknown-card',
                        `No card ${card.id} stands on ${device.name}, so it needs its column, title and ui`,
                        [...standing.keys()].map((id) => `card\t${id}`)
                    );
                }

                return kept;
            });

            return { heading: heading === undefined ? device.page.heading : heading === '' ? null : newHeading(heading), cards: next };
        });
    }

    async put(caller: string, { devices, revision, card, before, remove }: HomeCardChange): Promise<HomeWritten> {
        return await this.change(caller, devices, revision, card === undefined ? [] : [card], (device) => {
            const { heading, cards } = device.page;

            if (card !== undefined) {
                return { heading, cards: withCard(cards, card, before) };
            }

            if (!cards.some((candidate) => candidate.id === remove)) {
                throw new ToolRefusal(
                    'unknown-card',
                    `No card ${remove} stands on ${device.name}`,
                    cards.map((candidate) => `card\t${candidate.id}`)
                );
            }

            return { heading, cards: cards.filter((candidate) => candidate.id !== remove) };
        });
    }

    private admit(caller: string): HomeRole {
        const role = this.deps.roleOf(caller);

        if (role === null) {
            throw new ToolRefusal('not-home', 'Only the Home chat and a routine in Chats work on Home');
        }

        return role;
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
        written: readonly StoredCard[],
        next: (device: StoredDevice, heading: (title: string) => StoredHeading) => PageContent
    ): Promise<HomeWritten> {
        const { store, home } = this.deps;
        const role = this.admit(caller);
        const from = role === 'routine' ? this.deps.routineTitle(caller) : null;
        const here = this.promptDevice(caller);
        const open = await this.deps.openProjects();
        this.admit(caller);
        const warnings = this.checked(written, open);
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

        home.write(pages);

        return { revision: store.revision, devices: devices.map(({ id, name }) => ({ id, name })), warnings };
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
            throw new ToolRefusal('bad-ui', 'Nothing was written, since the ui of a card does not compile', errors);
        }

        return warnings;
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
