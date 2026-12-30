import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import { ClientSinks } from '@adecore/agents/host';
import type {
    ChatSendResult,
    ChatUiLinkReading,
    ChatUiQueryReading,
    HomeCard,
    HomeChat,
    HomeChoosePayload,
    HomeDevice,
    HomeLinkPayload,
    HomePreparePayload,
    HomeQueryPayload,
    HomeState,
    HomeTakePayload,
    ProjectNewChatPayload
} from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import { documentOf, homeCardOf } from './home-cards.ts';
import type { HomeChats } from './home-chat.ts';
import { projectsNotReachable, type HomeReadings } from './home-readings.ts';
import { filledCards, isEmptyPage, type HomeStore, type PageContent, type StoredDevice } from './home-store.ts';

interface HomeDeps {
    store: HomeStore;
    chats: HomeChats;
    readings: Pick<HomeReadings, 'query' | 'link' | 'choice' | 'requireOpen'>;
    /* Whether agents may reach the other open projects. */
    reachable(): boolean;
    send(chatId: string, text: string, requestId: string): Promise<ChatSendResult>;
    /* What the send under this request id was answered with, as far as the chat still has the message. */
    sentUnder(chatId: string, requestId: string): ChatSendResult | null;
    now(): number;
}

const MAX_CHOICES = 256;

const STALE_CARD = { code: 'block-stale', reason: 'This card was written again. Look at the new one.' };

/* The pages of Home as the person's devices see them: who watches which, and what a person does on a card. */
export class Home {
    private readonly deps: HomeDeps;
    private readonly sinks = new ClientSinks<SessionEvent>((clientId) => this.gone(clientId));
    /* Which device each connection is, from its first `home.watch` until it closes, so a prompt still has one after the page did. */
    private readonly devices = new Map<string, string>();
    private readonly watching = new Set<string>();
    /* The chats each device was last told of. */
    private readonly toldChats: Map<string, string>;
    /* The choices by request id, so one sent again after its reply got lost is answered with the first. */
    private readonly choices = new Map<string, Promise<ChatSendResult>>();
    /* The card whose choice a chat was asked with, for as long as the chat is there. */
    private readonly pressed = new Map<string, { text: string; card: string }>();

    /* One choice at a time goes out, so two pressed at once do not end up in the same empty chat. */
    private sending: Promise<unknown> = Promise.resolve();

    constructor(deps: HomeDeps) {
        this.deps = deps;
        this.toldChats = new Map(deps.store.devices.map(({ id }) => [id, this.chatsOf(id)]));
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    watch(clientId: string, device: HomeDevice): HomeState {
        // First, since it writes to disk: a device that could not be kept has no Home to tell anyone about.
        const met = this.deps.store.meet(device);
        this.devices.set(clientId, device.id);
        this.watching.add(clientId);

        if (met) {
            this.tell(() => true, clientId);
        }

        return this.stateOf(device.id);
    }

    unwatch(clientId: string): void {
        this.watching.delete(clientId);
    }

    /* The connection closed, and with it what it said of its device. */
    gone(clientId: string): void {
        this.devices.delete(clientId);
        this.watching.delete(clientId);
    }

    take({ deviceId, from, baseRev }: HomeTakePayload): HomeState {
        const device = this.known(deviceId);
        const source = this.known(from);

        const cards = filledCards(source.page);

        // One whose agent still works on its first cards would leave this device with nothing.
        if (cards.length === 0 || from === deviceId) {
            throw new CodedError('nothing-to-take', 'That device has no page to take over.');
        }

        if (device.page.rev !== baseRev) {
            throw new CodedError('rev-conflict', 'This page was written again. Look at it before you replace it.');
        }

        this.write(new Map([[deviceId, { heading: source.page.heading, cards }]]));

        return this.stateOf(deviceId);
    }

    forget(deviceId: string): void {
        if ([...this.watching].some((clientId) => this.devices.get(clientId) === deviceId)) {
            throw new CodedError('device-in-use', 'That device has Home open now.');
        }

        if (this.deps.store.forget(deviceId)) {
            this.tell(() => true);
            this.deps.chats.sweepSoon();
        }
    }

    start(clientId: string, payload: ProjectNewChatPayload): Promise<HomeChat> {
        return this.deps.chats.start(this.deviceOf(clientId), payload);
    }

    prepare(clientId: string, payload: HomePreparePayload): Promise<HomeChat> {
        return this.deps.chats.prepare(this.deviceOf(clientId), payload);
    }

    /* Tells each device whose chats are others than before, or gone with their view. */
    chatsMoved(): void {
        const moved = new Set(this.deps.store.devices.map(({ id }) => id).filter((id) => this.toldChats.get(id) !== this.chatsOf(id)));

        for (const deviceId of moved) {
            this.toldChats.set(deviceId, this.chatsOf(deviceId));
        }

        if (moved.size > 0) {
            this.tell((deviceId) => moved.has(deviceId));
        }
    }

    /* The title of the card a prompt of this chat was pressed on; null for one a person typed. */
    cardOf(chatId: string, text: string): string | null {
        const pressed = this.pressed.get(chatId);

        return pressed?.text === text ? pressed.card : null;
    }

    async query({ deviceId, cardId, revision, query, values }: HomeQueryPayload): Promise<ChatUiQueryReading> {
        const card = this.card(deviceId, cardId, revision);

        return card === null ? { state: 'refused', readAt: this.deps.now(), ...STALE_CARD } : await this.deps.readings.query(deviceId, card, query, values);
    }

    async link({ deviceId, cardId, revision, nodeId, values, reads }: HomeLinkPayload): Promise<ChatUiLinkReading> {
        const card = this.card(deviceId, cardId, revision);

        return card === null ? { state: 'plain', ...STALE_CARD } : await this.deps.readings.link(deviceId, card, nodeId, values, reads);
    }

    /*
     * Sends a choice on a card as the next question of its device.
     * One that was refused sent nothing, so the same press may try again.
     */
    choose(payload: HomeChoosePayload): Promise<ChatSendResult> {
        const { requestId } = payload;

        if (requestId === undefined) {
            return this.chooseOnce(payload);
        }

        const earlier = this.choices.get(requestId);

        if (earlier !== undefined) {
            return earlier;
        }

        const sending = this.chooseOnce(payload);
        this.choices.set(requestId, sending);

        if (this.choices.size > MAX_CHOICES) {
            this.choices.delete(this.choices.keys().next().value!);
        }

        sending.catch(() => this.choices.delete(requestId));

        return sending;
    }

    /*
     * Whether a client may read the UI blocks of this chat because it is one of Home, whose project no window holds.
     * Only a connection that said which device it is, and no other chat of Chats.
     */
    converses(clientId: string, chatId: string): boolean {
        return this.devices.has(clientId) && this.deps.chats.has(chatId);
    }

    /* Writes the pages of these devices, all or none, and tells the clients on them. */
    write(pages: ReadonlyMap<string, PageContent>): void {
        const { store } = this.deps;
        // The other devices list only whether there is a page to take over, not every time it is written.
        const listed = [...pages].some(([deviceId, page]) => isEmptyPage(this.known(deviceId).page) !== isEmptyPage(page));
        store.write(pages);
        this.tell((deviceId) => listed || pages.has(deviceId));
    }

    private known(deviceId: string): StoredDevice {
        const device = this.deps.store.device(deviceId);

        if (device === null) {
            throw new CodedError('device-not-found', 'That device has no Home on this machine.');
        }

        return device;
    }

    private deviceOf(clientId: string): string {
        const deviceId = this.devices.get(clientId);

        if (deviceId === undefined) {
            throw new CodedError('device-not-found', 'This connection did not say which device it is.');
        }

        return deviceId;
    }

    private chatsOf(deviceId: string): string {
        const { chat, next, leaving } = this.deps.chats.of(deviceId);

        return [chat, next, ...leaving].map((held) => held?.chatId ?? '').join(' ');
    }

    private card(deviceId: string, cardId: string, revision: string): HomeCard | null {
        const stored = this.deps.store.device(deviceId)?.page.cards.find((card) => card.id === cardId);
        const card = stored === undefined ? null : homeCardOf(stored);

        return card?.revision === revision ? card : null;
    }

    private async chooseOnce(payload: HomeChoosePayload): Promise<ChatSendResult> {
        const { store, chats, readings, reachable, sentUnder } = this.deps;
        const { deviceId, cardId, revision, choiceId, values, reads, requestId = randomUUID() } = payload;

        const kept = store.choice(requestId);

        if (kept !== null) {
            return kept;
        }

        // Before the card, which its agent may have written again since: the machine may have stopped before it kept the choice, and then only the chat knows.
        if (payload.requestId !== undefined && chats.of(deviceId).chat !== null) {
            const { chatId } = await chats.start(deviceId, {});
            const taken = sentUnder(chatId, requestId);

            if (taken !== null) {
                return taken;
            }
        }

        const pressed = (): HomeCard => {
            const card = this.card(deviceId, cardId, revision);

            if (card === null) {
                throw new CodedError(STALE_CARD.code, STALE_CARD.reason);
            }

            return card;
        };

        const live = reachable();
        const { label, context, about } = await readings.choice(deviceId, pressed(), choiceId, live, values, reads);
        const text = context === label ? label : `${label}\n\n${context}`;

        const ask = async (): Promise<ChatSendResult> => {
            const { chatId } = await chats.prepare(deviceId, {});
            // Reading and starting take a while, in which a project may close, the card be written again and the switch be turned off.
            await readings.requireOpen(about);
            const card = pressed();

            if (live && !reachable() && Object.keys(card.block.queries).length > 0) {
                throw projectsNotReachable();
            }

            return await this.ask(chatId, { text, card: card.title }, requestId);
        };
        const asking = this.sending.then(ask);
        this.sending = asking.catch(() => undefined);

        return await asking;
    }

    /* Sends what a choice says, and keeps that it did past the chat it went to. */
    private async ask(chatId: string, pressed: { text: string; card: string }, requestId: string): Promise<ChatSendResult> {
        const { store, chats, send } = this.deps;

        for (const gone of [...this.pressed.keys()].filter((id) => !chats.has(id))) {
            this.pressed.delete(gone);
        }

        this.pressed.set(chatId, pressed);
        const result = await send(chatId, pressed.text, requestId);
        await bestEffort('Keeping a choice on Home', (async () => store.keepChoice(requestId, result))());

        return result;
    }

    private stateOf(deviceId: string): HomeState {
        const { store, chats } = this.deps;

        return {
            deviceId,
            ...chats.of(deviceId),
            document: documentOf(this.known(deviceId).page),
            devices: store.devices.map(({ id, name, kind, page }) => ({ id, name, kind, updatedAt: isEmptyPage(page) ? null : page.updatedAt }))
        };
    }

    /* Hands each client on a device `hears` holds for the Home of that device. */
    private tell(hears: (deviceId: string) => boolean, except: string | null = null): void {
        for (const clientId of this.watching) {
            const deviceId = this.devices.get(clientId);

            if (deviceId !== undefined && clientId !== except && hears(deviceId)) {
                this.sinks.to(clientId, { event: 'home.changed', payload: this.stateOf(deviceId) });
            }
        }
    }
}
