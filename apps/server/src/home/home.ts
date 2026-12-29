import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import { ClientSinks } from '@adecore/agents/host';
import type {
    ChatSendPayload,
    ChatSendResult,
    ChatUiChoicePayload,
    ChatUiLinkReading,
    ChatUiQueryReading,
    HomeCard,
    HomeChat,
    HomeChoosePayload,
    HomeDevice,
    HomeLinkPayload,
    HomeQueryPayload,
    HomeState,
    HomeTakePayload,
    ProjectNewChatPayload
} from '@ruimte/contracts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import { documentOf, homeCardOf } from './home-cards.ts';
import type { HomeChats } from './home-chat.ts';
import { projectsNotReachable, type HomeReadings } from './home-readings.ts';
import { filledCards, isEmptyPage, type HomeStore, type PageContent, type StoredDevice } from './home-store.ts';
import type { MessageIdentity, PromptDevices, PromptOrigin } from './prompt-devices.ts';

interface HomeDeps {
    store: HomeStore;
    chats: HomeChats;
    prompts: PromptDevices;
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
    /* The choices by request id, so one sent again after its reply got lost is answered with the first. */
    private readonly choices = new Map<string, Promise<ChatSendResult>>();
    private toldChat: string | null;

    constructor(deps: HomeDeps) {
        this.deps = deps;
        this.toldChat = deps.chats.current?.chatId ?? null;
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

        if (isEmptyPage(source.page) || from === deviceId) {
            throw new CodedError('nothing-to-take', 'That device has no page to take over.');
        }

        if (device.page.rev !== baseRev) {
            throw new CodedError('rev-conflict', 'This page was written again. Look at it before you replace it.');
        }

        this.write(new Map([[deviceId, { heading: source.page.heading, cards: filledCards(source.page) }]]));

        return this.stateOf(deviceId);
    }

    forget(deviceId: string): void {
        if ([...this.watching].some((clientId) => this.devices.get(clientId) === deviceId)) {
            throw new CodedError('device-in-use', 'That device has Home open now.');
        }

        if (this.deps.store.forget(deviceId)) {
            this.tell(() => true);
        }
    }

    async start(payload: ProjectNewChatPayload): Promise<HomeChat> {
        const chat = await this.deps.chats.start(payload);
        this.chatMoved();

        return chat;
    }

    /* Tells every device once the Home chat is another one, or gone with its view. */
    chatMoved(): void {
        const chatId = this.deps.chats.current?.chatId ?? null;

        if (chatId !== this.toldChat) {
            this.toldChat = chatId;
            this.tell(() => true);
        }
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
     * Sends a choice on a card to the Home chat, which is made when a card came from a routine before anyone asked anything.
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
     * Sends a message of a client, remembering where it came from when it goes to the Home chat. A client may leave the
     * request id out, and the message is followed by it, so it gets one here.
     */
    async sendFrom(clientId: string, payload: ChatSendPayload, send: (payload: ChatSendPayload) => Promise<ChatSendResult>): Promise<ChatSendResult> {
        if (this.deps.chats.current?.chatId !== payload.chatId) {
            return await send(payload);
        }

        const message = { ...payload, requestId: payload.requestId ?? randomUUID() };

        return await this.followed({ requestId: message.requestId }, this.originOf(clientId), message.text, () => send(message));
    }

    /* The same for a choice in an answer. */
    async chooseFrom(clientId: string, payload: ChatUiChoicePayload, send: () => Promise<ChatSendResult>): Promise<ChatSendResult> {
        return this.deps.chats.current?.chatId === payload.chatId
            ? await this.followed({ uiChoice: payload }, this.originOf(clientId), null, send)
            : await send();
    }

    /* A queued message was written again. One of another chat is none of ours, and may have the request id of one that is. */
    editedFrom(clientId: string, chatId: string, message: MessageIdentity): void {
        if (this.deps.chats.current?.chatId === chatId) {
            this.deps.prompts.edited(message, this.devices.get(clientId) ?? null);
        }
    }

    withdrawn(chatId: string, message: MessageIdentity): void {
        if (this.deps.chats.current?.chatId === chatId) {
            this.deps.prompts.withdrawn(message);
        }
    }

    /*
     * Whether a client may read the UI blocks of this chat because it is the Home chat, whose project no window holds.
     * Only a connection that said which device it is, and no other chat of Chats.
     */
    converses(clientId: string, chatId: string): boolean {
        return this.devices.has(clientId) && this.deps.chats.current?.chatId === chatId;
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

    private card(deviceId: string, cardId: string, revision: string): HomeCard | null {
        const stored = this.deps.store.device(deviceId)?.page.cards.find((card) => card.id === cardId);
        const card = stored === undefined ? null : homeCardOf(stored);

        return card?.revision === revision ? card : null;
    }

    private async chooseOnce(payload: HomeChoosePayload): Promise<ChatSendResult> {
        const { chats, readings, reachable, send, sentUnder } = this.deps;
        const { deviceId, cardId, revision, choiceId, values, reads, requestId = randomUUID() } = payload;

        // Before the card, which its agent may have written again since: after a restart only the chat knows a choice was sent.
        if (payload.requestId !== undefined && chats.current !== null) {
            const { chatId } = await this.start({});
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
        const { chatId } = await this.start({});
        // Reading and starting take a while, in which a project may close, the card be written again and the switch be turned off.
        await readings.requireOpen(about);
        const card = pressed();

        if (live && !reachable() && Object.keys(card.block.queries).length > 0) {
            throw projectsNotReachable();
        }

        const text = context === label ? label : `${label}\n\n${context}`;

        return await this.followed({ requestId }, { deviceId, card: card.title }, text, () => send(chatId, text, requestId));
    }

    private originOf(clientId: string): PromptOrigin {
        return { deviceId: this.devices.get(clientId) ?? null, card: null };
    }

    private async followed<T>(message: MessageIdentity, origin: PromptOrigin, text: string | null, send: () => Promise<T>): Promise<T> {
        const ended = this.deps.prompts.sending(message, origin, text);

        try {
            const result = await send();
            ended(true);

            return result;
        } catch (e) {
            ended(false);
            throw e;
        }
    }

    private stateOf(deviceId: string): HomeState {
        const { store, chats } = this.deps;

        return {
            deviceId,
            chat: chats.current,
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
