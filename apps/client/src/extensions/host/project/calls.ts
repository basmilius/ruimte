import { ActionRefusal, type ActionInput, type ActionName, type ActionOutput } from '@ruimte/actions';
import {
    extensionActionInputToWire,
    extensionActionOutputGap,
    extensionActionOutputOf,
    extensionArgsToJson,
    extensionCallAction,
    extensionCallAnswer,
    extensionErrorCodeOf,
    extensionValueFromJson,
    type ExtensionResult
} from '@ruimte/contracts';
import type { ExtensionProjectCall, ExtensionProjectFunction } from '@ruimte/contracts/extension-project-calls';
import { perform } from '@/action-port/perform';
import { assertScope, callScope, currentProjectId, untilAborted } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import type { Transport } from '@/transport';
import { fireAndForget } from '@/transport-api/transport';
import { diagramClient, drawingClient, projectClient } from '@/workspace/connections';
import type * as PublicClient from '../../../../../../packages/extension/client';

export type Settle = <Value>(what: string, run: () => Value | Promise<Value>) => Promise<ExtensionResult<Value>>;

/* What the areas of `ProjectApi` take from the API of one load of an extension. */
export interface ProjectCallHost {
    readonly id: string;
    readonly name: string;
    // Each names a call by its path, and checks its permission and that the load is still in place.
    readonly settle: Settle;
    attempt<Value>(what: string, run: () => Value): ExtensionResult<Value>;
    /* Lets go with the extension, or at once when it went already, or earlier through what this answers. */
    hold(dispose: () => void): () => void;
    whileLive<Args extends unknown[]>(run: (...args: Args) => void): (...args: Args) => void;
    live(): boolean;
    assertLive(): void;
    reportFailure(what: string): (text: string) => void;
    /* Runs a listener of the extension by itself, while its load is in place, with its failure said under `what`. */
    tell(what: string, listener: () => unknown): void;
    /* Where a path really leads, judged on the machine as a read is, without reading it. */
    checkOnMachine(link: Transport, path: string): Promise<{ full: string; kind: 'file' | 'directory' | 'missing' }>;
    readOnMachine(link: Transport, path: string): Promise<{ path: string; within: string }>;
    may(permission: string): boolean;
}

type ValueOf<Answer> = Answer extends Promise<PublicClient.Result<infer Value>> ? Value : never;
type WindowCall<Call> = Call extends (...args: infer Args) => infer Answer ? (...args: Args) => ValueOf<Answer> | Promise<ValueOf<Answer>> : never;

/* What the types of an overload cannot say: an answer that depends on an option. */
interface ReshapedCalls {
    'files.readText'(path: string, options?: { version?: boolean }): Promise<string | PublicClient.VersionedText>;
    'files.readBytes'(path: string, options?: { version?: boolean }): Promise<Uint8Array | PublicClient.VersionedBytes>;
    'agents.run'(prompt: string, options: PublicClient.AgentRunOptions | undefined, signal: AbortSignal | undefined): Promise<{ text: string }>;
}

/*
 * The calls of an area this window answers itself, with the arguments already held to the call: what stands on the canvas or in
 * the document of the person in front of it, and what a machine from before `extension.projectCall` answers too. Every other call
 * goes to the machine, so a new one needs nothing here.
 */
export type WindowCalls<Area extends string = string> = {
    [Name in ExtensionProjectCall & `${Area}.${string}`]?: Name extends keyof ReshapedCalls ? ReshapedCalls[Name] : WindowCall<ExtensionProjectFunction<Name>>;
};

/* Runs what `extension.agentStop` stops once the signal aborts; the call answers `cancelled` at once. */
export async function stoppable<Value>(link: Transport, signal: AbortSignal | undefined, work: (runId?: string) => Promise<Value>): Promise<Value> {
    if (signal === undefined) {
        return work();
    }

    const runId = crypto.randomUUID();
    const stop = (): void => void fireAndForget('extension.agentStop', extensionRequest(link, 'extension.agentStop', { runId }));

    signal.addEventListener('abort', stop, { once: true });

    try {
        return await untilAborted(signal, () => work(runId));
    } finally {
        signal.removeEventListener('abort', stop);
    }
}

/*
 * Puts what this window holds in the files of the project, and answers once the machine has it: a view or a drawing made a
 * moment ago is one the machine does not know, and its write would meet the edits still on their way.
 */
export async function windowSaved(): Promise<void> {
    const scope = callScope();

    try {
        await Promise.all([drawingClient.flush(), diagramClient.flush()]);
        await projectClient.flush();
    } catch {
        throw new Refused('unavailable', 'This window could not save the project first');
    }

    assertScope(scope);

    const block = projectClient.wholeSaveBlock();

    // A window that holds no project open has nothing of its own to save.
    if (block !== null && block !== 'closed') {
        throw new Refused('unavailable', 'This window could not save the project first');
    }
}

/* A call on what this window may hold unsaved: the machine answers it once it has all of it. */
export async function callMachineSaved(id: string, call: ExtensionProjectCall, args: readonly unknown[]): Promise<unknown> {
    await windowSaved();

    return callMachine(id, call, args);
}

/* An action of the client as the person at this window, who already answered or had nothing to answer, with its refusal in the words of the API. */
export async function performed<Name extends ActionName>(action: Name, input: ActionInput<Name>): Promise<ActionOutput<Name>> {
    try {
        return await perform(action, input, { confirmed: true });
    } catch (e) {
        if (e instanceof ActionRefusal) {
            throw new Refused(extensionErrorCodeOf(e.code), e.message);
        }

        throw e;
    }
}

/* A call the machine answers, in the project in front: as one of its actions, or by the handler `server/` reaches too. */
export async function callMachine(id: string, call: ExtensionProjectCall, args: readonly unknown[], signal?: AbortSignal): Promise<unknown> {
    const { link } = callScope();
    const projectId = currentProjectId();
    const mapped = extensionCallAction(call, args);

    if (mapped === null) {
        const { value } = await stoppable(link, signal, (runId) =>
            extensionRequest(link, 'extension.projectCall', {
                id,
                projectId,
                call,
                args: extensionArgsToJson(args),
                ...(runId === undefined ? {} : { runId })
            })
        );

        return extensionValueFromJson(value);
    }

    const { action, input } = mapped;
    const { output } = await extensionRequest(link, 'extension.action', { id, projectId, action, input: extensionActionInputToWire(action, input) });
    const gap = extensionActionOutputGap(action, output);

    if (gap !== null) {
        throw new Refused('unavailable', gap);
    }

    return extensionCallAnswer(call, extensionActionOutputOf(action, output));
}
