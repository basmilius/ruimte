import type { BackendHost, BackendLaunch, BackendRunner, CarriedBackend, ChatBackend } from '@adecore/agents/chat';
import type { ChatProvider } from '@adecore/agents/providers';
import { AgentKindSchema, type AgentKind } from '@ruimte/contracts';
import { z } from 'zod';
import { CHAT_TOKEN_VARIABLE } from '../ruimte-mcp.ts';
import { runsInHost } from './chat-backends.ts';
import type { HeldChat } from './chat-protocol.ts';
import type { HostConnection } from './connection.ts';
import { HostedBackend, hostedLaunch, type ChatNote } from './hosted-backend.ts';
import type { ProcessHosts } from './hosts.ts';

const ChatNoteSchema = z.object({ chatId: z.string(), kind: AgentKindSchema, token: z.string().nullable(), state: z.unknown() });

/* Where the chats of this daemon run, and what the last daemon left of them. */
export interface ChatRunner extends BackendRunner {
    /* Finds what was left, before any chat is loaded. */
    connect(): Promise<void>;
    /* The token the CLI left for this chat calls the daemon with, told once; null when none was left. */
    leftToken(chatId: string): string | null;
}

/* What the chats of a daemon tell the one that runs them. */
export interface ChatRunnerInput {
    /* Whether a stop now makes way for another daemon. */
    handsOver(): boolean;
    /* The version last found of the CLI of this kind. */
    versionOf(kind: AgentKind): string | null;
}

interface HostedChatsOptions extends ChatRunnerInput {
    hosts: ProcessHosts;
    newKey(): string;
}

/* Runs the agent CLIs of the chats in the process host, so a turn goes on while the daemon is replaced. */
export class HostedChats implements ChatRunner {
    private readonly options: HostedChatsOptions;
    private readonly left = new Map<string, { host: HostConnection; chat: HeldChat; note: ChatNote }>();
    private readonly tokens = new Map<string, string>();

    constructor(options: HostedChatsOptions) {
        this.options = options;
    }

    async connect(): Promise<void> {
        for (const host of await this.options.hosts.earlier()) {
            for (const chat of host.heldChats) {
                const note = ChatNoteSchema.safeParse(chat.left);

                if (!note.success || this.left.has(note.data.chatId)) {
                    host.send({ type: 'chat.drop', key: chat.key });
                    continue;
                }

                const { chatId, token } = note.data;
                this.left.set(chatId, { host, chat, note: note.data });

                if (token !== null) {
                    this.tokens.set(chatId, token);
                }
            }
        }
    }

    create({ chatId, provider }: { chatId: string; provider: ChatProvider }, launch: BackendLaunch, host: BackendHost): ChatBackend {
        if (!runsInHost(provider.kind) || this.options.hosts.unavailable) {
            return provider.createBackend(launch, host);
        }

        const { kind } = provider;
        const version = (): string | null => this.options.versionOf(kind);

        return HostedBackend.make(
            {
                key: this.options.newKey(),
                note: { chatId, kind, token: launch.env[CHAT_TOKEN_VARIABLE] ?? null },
                calls: { saveGeneratedImage: launch.saveGeneratedImage, owesWake: launch.owesWake },
                host,
                version
            },
            {
                launch: hostedLaunch(kind, version(), launch),
                connect: () => this.options.hosts.current(),
                inDaemon: provider.createBackend(launch, host)
            }
        );
    }

    handsOver(): boolean {
        return this.options.handsOver();
    }

    carriedChats(): readonly string[] {
        return [...this.left.keys()];
    }

    carried(chatId: string): CarriedBackend | null {
        const left = this.left.get(chatId);

        if (left === undefined) {
            return null;
        }

        this.left.delete(chatId);
        const { host, chat, note } = left;
        const { state, ...known } = note;

        return {
            state,
            adopt: (calls, backendHost) =>
                HostedBackend.adopt({ key: chat.key, note: known, calls, host: backendHost, version: () => this.options.versionOf(known.kind) }, host, chat),
            drop: () => host.send({ type: 'chat.drop', key: chat.key })
        };
    }

    leftToken(chatId: string): string | null {
        const token = this.tokens.get(chatId) ?? null;
        this.tokens.delete(chatId);

        return token;
    }
}
