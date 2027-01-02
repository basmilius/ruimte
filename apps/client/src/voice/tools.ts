import { ActionRefusal, VOICE_CONTROL_TOOL, VOICE_TOOL_ACTIONS, type ActionName, type ActionOutput, type ActionResult } from '@ruimte/actions';
import {
    actionInput,
    confirmationOf,
    confirmationRequestOutput,
    failedActionOutput,
    NOT_SPOKEN,
    objectArguments,
    spokeSince,
    voiceReplyOf,
    type VoiceChatFollowUp,
    type VoiceReplyWords,
    type VoiceWatchedSession
} from '@ruimte/voice';
import i18next from 'i18next';
import { clientRegistry, VOICE_ACTION_CALL } from '@/action-port/perform';
import { accentLabel } from '@/canvas-model/accents';
import { looseChat } from '@/project/loose-chats';
import { currentEndpointId } from '@/state/current-endpoint';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { endpointOfNodeId } from '@/state/node-endpoint';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import type { VoiceActionKind } from '@/voice/state';
import { voiceWorkspaceRevision } from '@/voice/workspace-context';

/* What the activity log shows a person; the message beside it is for the model and stays English. */
function activity(key: string): string {
    return i18next.t(`voice:activity.${key}`);
}

const REPLY_WORDS: VoiceReplyWords = {
    activity,
    machine: (endpointId) => useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === endpointId)?.label ?? endpointId,
    color: (accent) => (accent === null ? i18next.t('canvas:menu.noAccent') : accentLabel(accent))
};

interface ToolAction {
    kind: VoiceActionKind;
    label: string;
    detail: string;
    /* Rejects with the reason when the action can no longer be taken back. */
    undo?: () => Promise<void>;
}

interface VoiceToolExecution {
    output: Record<string, unknown>;
    action?: ToolAction;
    followUp?: VoiceChatFollowUp;
    watch?: VoiceWatchedSession;
    clearedChatKey?: string;
}

/* The switch in Settings speaks of deletions, so only what removes something skips its question when it is off. */
const DELETIONS: ReadonlySet<ActionName> = new Set(['view.delete', 'node.delete', 'layout.delete', 'chat.clear', 'terminal.clear']);

function failed(message: string, data: Record<string, unknown> = {}): VoiceToolExecution {
    return {
        output: { ok: false, message, ...data }
    };
}

function failureOf(result: ActionResult): VoiceToolExecution {
    switch (result.status) {
        case 'needs_confirmation':
            return { output: confirmationRequestOutput(result) };
        case 'failed':
            return { output: failedActionOutput(result) };
        default:
            return failed('The action could not be completed.', { code: result.status });
    }
}

function completed(name: ActionName, output: Record<string, unknown>, undoToken: string | undefined, endpointId: string): VoiceToolExecution {
    const reply = voiceReplyOf(name, output, REPLY_WORDS);
    const execution: VoiceToolExecution = { output: { ok: true, message: reply.message, ...output } };
    if (reply.entry) {
        execution.action = { ...reply.entry };
        if (undoToken) {
            execution.action.undo = async () => {
                const result = await (await clientRegistry()).undo(undoToken, VOICE_ACTION_CALL);

                if (result.status === 'failed') {
                    throw new ActionRefusal(result.error.code, result.error.message);
                }
            };
        }
    }
    if (name === 'chat.clear') {
        const { chatId } = output as ActionOutput<'chat.clear'>;
        execution.clearedChatKey = endpointKey(looseChat(chatId)?.endpointId ?? endpointId, chatId);
    }
    return execution;
}

async function executed(name: ActionName, input: Record<string, unknown>): Promise<ActionResult> {
    const revision = voiceWorkspaceRevision();
    const result = await (await clientRegistry()).execute(name, input, VOICE_ACTION_CALL);
    if (result.status !== 'needs_confirmation') {
        return result;
    }
    if (revision !== voiceWorkspaceRevision()) {
        return {
            status: 'failed',
            action: name,
            error: { code: 'workspace-changed', message: 'The project changed before confirmation. Request the action again.' }
        };
    }
    if (!DELETIONS.has(name) || useSettings.getState().voiceConfirmDestructiveActions) {
        return result;
    }
    return (await clientRegistry()).confirm(result.confirmationToken, true, VOICE_ACTION_CALL);
}

/* Every prompt Voice sends is followed, since the speech model only asked for a report when a person happened to say so. */
function sent(output: ActionOutput<'chat.send'>, prompt: string, endpointId: string, project: string): VoiceToolExecution {
    const execution: VoiceToolExecution = {
        output: {
            ok: true,
            message: `${output.queued ? 'Queued' : 'Submitted'} the prompt in “${output.chat}”. Ruimte reports when it finishes or waits for the user.`,
            ...output
        },
        action: {
            kind: 'chat',
            label: activity(output.queued ? 'queuedPrompt' : 'prompted'),
            detail: `${output.chat}: ${prompt.slice(0, 120)}`
        }
    };
    if (output.turnId === undefined) {
        return execution;
    }
    return {
        ...execution,
        followUp: { key: endpointKey(endpointId, output.chatId), chatId: output.chatId, project, chat: output.chat, turnId: output.turnId }
    };
}

function terminalWatch(nodeId: string, name: string, project: string): VoiceWatchedSession {
    return { key: endpointKey(endpointOfNodeId(nodeId), nodeId), kind: 'terminal', name, project };
}

/* A terminal agent says nothing over the wire about its answer, but its status tells when it finished or waits. */
function watchedTerminal(name: ActionName, input: Record<string, unknown>, output: Record<string, unknown>, project: string): VoiceWatchedSession | undefined {
    if (name === 'node.create') {
        const created = output as ActionOutput<'node.create'>;
        return created.kind === 'terminal' && input.provider != null ? terminalWatch(created.nodeId, created.node, project) : undefined;
    }
    if (name === 'terminal.resumeAgent') {
        const resumed = output as ActionOutput<'terminal.resumeAgent'>;
        return terminalWatch(resumed.terminalId, resumed.terminal, project);
    }
    return undefined;
}

async function runAction(name: ActionName, args: Record<string, unknown>): Promise<VoiceToolExecution> {
    const endpointId = currentEndpointId();
    const project = useProject.getState().current?.name ?? 'Untitled project';
    const input = actionInput(name, args);
    const result = await executed(name, input);
    if (result.status !== 'completed') {
        return failureOf(result);
    }
    if (result.action === 'chat.send') {
        const output = result.output as ActionOutput<'chat.send'>;
        const loose = looseChat(output.chatId);
        return sent(output, String(input.prompt), loose?.endpointId ?? endpointId, loose?.project ?? project);
    }
    const output = result.output as Record<string, unknown>;
    const execution = completed(result.action, output, result.undoToken, endpointId);
    const watch = watchedTerminal(result.action, input, output, project);
    return watch ? { ...execution, watch } : execution;
}

async function controlAction(args: Record<string, unknown>): Promise<VoiceToolExecution> {
    const answer = confirmationOf(args);
    if (!answer) {
        return failed('Choose confirm or cancel and provide the confirmation token.', { code: 'invalid-confirmation' });
    }
    const endpointId = currentEndpointId();
    const result = await (await clientRegistry()).confirm(answer.token, answer.approved, VOICE_ACTION_CALL);
    return result.status === 'completed' ? completed(result.action, result.output as Record<string, unknown>, result.undoToken, endpointId) : failureOf(result);
}

async function runVoiceTool(tool: string, rawArguments: string): Promise<VoiceToolExecution> {
    if (useProject.getState().switching) {
        return failed('A project switch is in progress. Wait and inspect the workspace before retrying.', { code: 'project-switching' });
    }
    const args = objectArguments(rawArguments);
    if (!args) {
        return failed('The tool arguments were not valid JSON.', { code: 'invalid-arguments' });
    }
    if (tool === VOICE_CONTROL_TOOL) {
        return controlAction(args);
    }
    const actions = VOICE_TOOL_ACTIONS.get(tool);
    if (!actions) {
        return failed(`Ruimte does not support the tool “${tool}”.`, { code: 'unknown-tool' });
    }
    const action = actions.find((name) => name === args.action);
    if (!action) {
        return failed(`Choose one of ${actions.join(', ')} as the action of ${tool}.`, { code: 'unknown-action' });
    }
    return runAction(action, args);
}

/* A cancel stops a run the queue is still waiting on, so it runs beside the queue rather than behind it. */
export function bypassesQueue(tool: string, rawArguments: string): boolean {
    return VOICE_TOOL_ACTIONS.get(tool)?.includes('operation.cancel') === true && objectArguments(rawArguments)?.action === 'operation.cancel';
}

interface AskedConfirmation {
    /* Null for an answer to a request of a chat, which is read again on the answer. */
    revision: number | null;
    approval: boolean;
    askedAt: number;
}

const askedConfirmations = new Map<string, AskedConfirmation>();

/* `spokenAt` is when the person was last heard, which an allowed approval has to follow. */
export async function executeVoiceTool(tool: string, rawArguments: string, spokenAt: number | null = null): Promise<VoiceToolExecution> {
    const revision = voiceWorkspaceRevision();
    if (tool === VOICE_CONTROL_TOOL) {
        const args = objectArguments(rawArguments);
        const token = args?.confirmation_token;
        const asked = typeof token === 'string' ? askedConfirmations.get(token) : undefined;
        if (typeof token !== 'string' || asked === undefined || (asked.revision ?? revision) !== revision) {
            return failed('This confirmation no longer belongs to the current project. Request the action again.', { code: 'stale-confirmation' });
        }
        if (asked.approval && args !== null && confirmationOf(args)?.approved === true && !spokeSince(asked.askedAt, spokenAt)) {
            return failed(NOT_SPOKEN, { code: 'not-spoken' });
        }
        askedConfirmations.delete(token);
    }
    const result = await runVoiceTool(tool, rawArguments);
    const token = result.output.confirmation_token;
    if (typeof token === 'string') {
        const action = objectArguments(rawArguments)?.action;
        const approval = action === 'chat.approve';
        askedConfirmations.set(token, { revision: approval || action === 'chat.answer' ? null : revision, approval, askedAt: Date.now() });
        if (askedConfirmations.size > 100) {
            askedConfirmations.delete(askedConfirmations.keys().next().value!);
        }
    }
    const action = result.action;
    const undo = action?.undo;
    if (action && undo) {
        action.undo = async () => {
            if (voiceWorkspaceRevision() !== revision) {
                throw new Error('This action belongs to a previous workspace.');
            }

            await undo();
        };
    }
    return result;
}
