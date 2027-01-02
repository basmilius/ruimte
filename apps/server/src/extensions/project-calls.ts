import { extensionActionOutputOf } from '@ruimte/contracts/extension-client';
import {
    EXTENSION_PROJECT_CALLS,
    EXTENSION_SERVER_PROJECT_CALLS,
    extensionCallAction,
    extensionCallAnswer,
    extensionValueFromJson,
    extensionValueToJson,
    isExtensionProjectCall,
    isExtensionServerProjectCall
} from '@ruimte/contracts/extension-project-calls';
import { parseExtensionProjectArgs } from '@ruimte/contracts/extension-project-inputs';
import { folderOf, type ExtensionChatStart, type ExtensionGrant, type ProjectCallMachine, type ServerCaller, type StartedExtensionChat } from './calls/call.ts';
import { projectCallHandler } from './calls/index.ts';
import { assertProfile } from './calls/terminals.ts';
import { actionRefusal, agentStartRefusal, missingPermission, SendLimit, SentTurns } from './policy.ts';
import { ExtensionRefusal, refuse } from './refusal.ts';
import type { ExtensionTerminalOpen } from './terminals.ts';

export interface ProjectCallsOptions {
    /* Null for a host with no machine behind it, whose calls all answer `unavailable`. */
    machine: ProjectCallMachine | null;
    /* What the extension may do now, or a throw for one that is turned off or does not run here. */
    grantOf(id: string): Promise<ExtensionGrant>;
    now(): number;
}

/* One call as it crossed to the machine: its arguments are JSON, with bytes as `{ $bytes }`. */
export interface ProjectCallRequest {
    projectId: string;
    call: string;
    args: readonly unknown[];
    signal?: AbortSignal | undefined;
}

/*
 * The calls of `ProjectApi` on the machine, each held to its permission and its arguments here, whichever side asked. A
 * client and `server/` run the same handler (`calls/`).
 */
export class ExtensionProjectCalls {
    private readonly options: ProjectCallsOptions;
    private readonly sends: SendLimit;
    private readonly sent = new SentTurns();

    constructor(options: ProjectCallsOptions) {
        this.options = options;
        this.sends = new SendLimit(options.now);
    }

    /* A call a client makes for the extension. */
    async callFor(id: string, request: ProjectCallRequest): Promise<unknown> {
        return this.run(id, await this.options.grantOf(id), request, null);
    }

    async run(id: string, grant: ExtensionGrant, { projectId, call, args, signal }: ProjectCallRequest, server: ServerCaller | null): Promise<unknown> {
        if (!isExtensionServerProjectCall(call) || (server === null && !isExtensionProjectCall(call))) {
            throw new ExtensionRefusal('unavailable', `This machine does not answer ${call}; update Ruimte on it`);
        }

        const permission = isExtensionProjectCall(call) ? EXTENSION_PROJECT_CALLS[call] : EXTENSION_SERVER_PROJECT_CALLS[call];

        if (permission !== null) {
            refuse(missingPermission(id, permission, grant.permissions));
        }

        const parsed = parseExtensionProjectArgs(call, args.map(extensionValueFromJson));

        if (!parsed.ok) {
            throw new ExtensionRefusal('invalid-input', parsed.message);
        }

        const machine = this.machine();
        const action = extensionCallAction(call, parsed.args);

        if (action !== null) {
            const output = await machine.actions().run(id, projectId, action.action, action.input);

            return extensionValueToJson(extensionCallAnswer(call, extensionActionOutputOf(action.action, output)));
        }

        const handler = projectCallHandler(call);

        if (handler === undefined) {
            throw new ExtensionRefusal('unavailable', `This machine does not answer ${call}`);
        }

        const context = {
            extension: id,
            projectId,
            server,
            signal: signal ?? new AbortController().signal,
            grant,
            machine,
            // A loop of an extension and a chat runs in `server/`; what a client sends a person sees happen.
            countSend: (chatId: string) => refuse(server === null ? null : this.sends.take(id, chatId)),
            countNotification: () => refuse(this.sends.takeNotification(id)),
            sent: this.sent.of(id)
        };

        return extensionValueToJson(await handler(context, ...parsed.args));
    }

    private machine(): ProjectCallMachine {
        if (this.options.machine === null) {
            throw new ExtensionRefusal('unavailable', 'This machine runs nothing for an extension');
        }

        return this.options.machine;
    }

    /* A terminal for a client: one its extension opens, or with `picked` one whose profile a person chose from a menu. */
    async openTerminal(id: string, start: ExtensionTerminalOpen): Promise<{ nodeId: string }> {
        const grant = await this.options.grantOf(id);

        // A person's own pick asks nothing of the extension but the profile itself.
        if (start.picked !== true) {
            refuse(missingPermission(id, 'terminals.control', grant.permissions));
        }

        if (start.profile !== undefined) {
            assertProfile(id, grant, start.profile);
        } else if (start.picked === true) {
            throw new ExtensionRefusal('invalid-input', 'A person picks a profile, so the terminal names one');
        }

        if (start.command !== undefined && start.profile !== undefined) {
            throw new ExtensionRefusal('invalid-input', 'A terminal runs a command or a profile, not both');
        }

        return this.machine().terminals().open(id, start, grant.check);
    }

    /* A chat a person sees, placed where the client says. */
    async startAgent(id: string, start: ExtensionChatStart): Promise<StartedExtensionChat> {
        const grant = await this.options.grantOf(id);

        refuse(agentStartRefusal(id, start, grant.permissions));

        return this.machine().chats().start(id, start, grant.check);
    }

    /* An action of the machine, within the list and the manifest. Both checked here, so the client's own check is only a courtesy. */
    async runAction(id: string, projectId: string, action: string, input: unknown): Promise<unknown> {
        refuse(actionRefusal(id, action, (await this.options.grantOf(id)).permissions));

        return this.machine().actions().run(id, projectId, action, input);
    }

    /* A path of the project a client is about to open, follow or place on the canvas, judged as a read without reading it. */
    async checkFile(id: string, projectId: string, path: string): Promise<{ kind: 'file' | 'directory' | 'missing' }> {
        await this.options.grantOf(id);

        return { kind: await this.machine().files().check(projectId, path) };
    }

    /* A file whose diff a client is about to open, judged as `git.diff` judges it without reading it. Like `files.open`, it takes no permission. */
    async checkDiff(
        id: string,
        projectId: string,
        path: string,
        repository: string,
        staged: boolean
    ): Promise<{ root: string; path: string; conflicted: boolean }> {
        await this.options.grantOf(id);

        const machine = this.machine();

        return machine.git().checkDiff(folderOf({ machine, projectId }), repository, path, staged);
    }

    /*
     * The text a file viewer of the extension shows, which takes no permission: a person opened the file. It is read as
     * `files.readText` reads, so a viewer gets nothing outside the project, in `.git` or in `.ruimte`, also on a refresh.
     */
    async viewFile(id: string, projectId: string, path: string): Promise<{ text: string; version: string }> {
        await this.options.grantOf(id);

        return this.machine().files().readText(projectId, path);
    }

    /* Refuses a request a client makes for an extension without `permission`, for a request that reads or runs no more than that. */
    async requirePermission(id: string, permission: string): Promise<void> {
        refuse(missingPermission(id, permission, (await this.options.grantOf(id)).permissions));
    }
}
