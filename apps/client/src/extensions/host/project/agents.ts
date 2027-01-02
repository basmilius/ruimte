import { assertOptions, missingPermissionMessage, STREAM_OPTIONS, type ExtensionResult } from '@ruimte/contracts';
import { heldCopy } from '@/extensions/host/held-copy';
import { stoppable, windowSaved, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { agentCanvasId } from '@/extensions/host/project/canvas';
import { callScope, currentProjectId, RUN_STOPPED } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import { onDrawnChatShow } from '@/state/drawn-chat-shows';
import { fireAndForget } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import type * as PublicClient from '../../../../../../packages/extension/client';

type Piece = ExtensionResult<{ text: string }>;

function cancelledRun(): Piece {
    return { ok: false, error: { code: 'cancelled', message: RUN_STOPPED } };
}

/* A prompt with its context under it, as the machine hands it to the CLI. */
function promptOf(prompt: string, { context = [], provider }: PublicClient.AgentRunOptions = {}): { prompt: string; provider?: string } {
    return { prompt: [prompt, ...context].join('\n\n'), ...(provider === undefined ? {} : { provider }) };
}

export function agentsCalls({ id, name, may }: ProjectCallHost): WindowCalls<'agents'> {
    return {
        'agents.run': async (prompt, options, signal) => {
            const { link } = callScope();
            const { text } = await stoppable(link, signal, (runId) =>
                extensionRequest(link, 'extension.agentRun', {
                    id,
                    ...promptOf(prompt, options),
                    ...(runId === undefined ? {} : { runId }),
                    projectId: currentProjectId()
                })
            );

            return { text };
        },
        // A chat a person can see, follow and stop: on the canvas in front, or a view of its own with none there.
        'agents.start': async (options = {}) => {
            const { beside, view, folder, hidden, prompt, provider, model, effort, title, mode, worktree } = options;
            const { link } = callScope();

            if (worktree !== undefined && !may('worktrees.write')) {
                throw new Refused('permission-denied', missingPermissionMessage(name, 'worktrees.write'));
            }

            // A machine from before these reads past them, so the chat would work in the folder of the project itself.
            if ((model ?? effort ?? worktree) !== undefined && !machineAnswers(link.connection, 'extension.projectCall')) {
                throw new Refused('unavailable', 'This machine starts no chat with a model or a worktree; update Ruimte on it');
            }

            // A chat in another project's folder is a view of that project, and one the extension draws stands on no canvas.
            const viewId =
                folder !== undefined || hidden === true
                    ? null
                    : agentCanvasId({ ...(beside === undefined ? {} : { beside }), ...(view === undefined ? {} : { view }) });

            // The canvas and the node beside it may be ones only this window has so far.
            if (viewId !== null) {
                await windowSaved();
            }

            const { nodeId, worktree: made = null } = await extensionRequest(link, 'extension.agentStart', {
                id,
                projectId: currentProjectId(),
                ...(viewId === null ? {} : { viewId }),
                ...(beside === undefined ? {} : { beside: beside.id }),
                ...(provider === undefined ? {} : { provider }),
                ...(model === undefined ? {} : { model }),
                ...(effort === undefined ? {} : { effort }),
                ...(worktree === undefined ? {} : { worktree: worktree === true ? {} : worktree }),
                ...(title === undefined ? {} : { title }),
                ...(prompt === undefined ? {} : { prompt }),
                // Without one the machine takes the mode the person picked for new chats, which this client told it.
                ...(mode === undefined ? {} : { mode }),
                ...(folder === undefined ? {} : { folder }),
                ...(hidden === true ? { hidden: true } : {})
            });

            return { id: nodeId, worktree: made };
        }
    };
}

/* What of the agents only a window has: the pieces as they come, and a person who asks to see a chat it draws. */
export function agentAreas(host: ProjectCallHost): Pick<typeof PublicClient.agents, 'stream' | 'onShow'> {
    const { id, hold, tell } = host;

    return {
        // Copied here, since the loop reads them only once somebody asks for the first piece.
        stream(prompt, options) {
            assertOptions('agents.stream', options, STREAM_OPTIONS);

            return streamed(host, prompt, heldCopy(options));
        },
        // Stopped with the extension too, so a chat of one turned off opens as a view of its own again.
        onShow(listener) {
            return hold(onDrawnChatShow(id, (chatId) => tell('agents.onShow', () => listener({ id: chatId }))));
        }
    };
}

/* Each piece is a Result, so a run that fails ends with its reason rather than a throw out of the loop. */
async function* streamed(
    { id, attempt, settle, hold, live }: ProjectCallHost,
    prompt: string,
    { signal, ...options }: PublicClient.AgentRunOptions = {}
): AsyncGenerator<Piece> {
    const ready = attempt('agents.stream', currentProjectId);

    if (!ready.ok) {
        yield ready;

        return;
    }

    // Aborted before it began: no abort event comes any more, so the run would start and never be stopped.
    if (signal?.aborted === true) {
        yield cancelledRun();

        return;
    }

    // The run, its chunks and its stop stay on the machine it began on, whatever the window shows next.
    const { link } = callScope();
    const runId = crypto.randomUUID();
    const pieces: string[] = [];
    let wake = (): void => undefined;
    let done = false;
    const stop = link.on('extension.agentChunk', (chunk) => {
        if (chunk.runId === runId) {
            pieces.push(chunk.text);
            wake();
        }
    });
    const finished = settle('agents.stream', () =>
        extensionRequest(link, 'extension.agentStream', { id, runId, ...promptOf(prompt, options), projectId: ready.value })
    ).finally(() => {
        done = true;
        wake();
    });

    let stopped = false;
    const stopRun = (): void => void fireAndForget('extension.agentStop', extensionRequest(link, 'extension.agentStop', { runId }));
    // A run stopped says only that, and nothing of a piece the machine sent before it heard so.
    const abort = (): void => {
        stopped = true;
        stopRun();
        wake();
    };

    signal?.addEventListener('abort', abort);
    // A load taken down stops reading, and the run behind it stops with the loop.
    const letGo = hold(() => wake());

    try {
        while ((!done || pieces.length > 0) && live() && !stopped) {
            const text = pieces.shift();

            if (text !== undefined) {
                yield { ok: true, value: { text } };
            } else if (!done) {
                await new Promise<void>((resolve) => {
                    wake = resolve;
                });
            }
        }

        if (!live()) {
            return;
        }

        if (stopped) {
            yield cancelledRun();

            return;
        }

        const outcome = await finished;

        if (!outcome.ok) {
            yield outcome;
        }
    } finally {
        stop();
        letGo();
        signal?.removeEventListener('abort', abort);

        // A loop that broke off leaves no one to read the rest, so the process stops with it.
        if (!done && !stopped) {
            stopRun();
        }
    }
}
