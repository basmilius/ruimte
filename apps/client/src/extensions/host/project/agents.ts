import { readChatPreferences } from '@adecore/agents-react/chat';
import type { ExtensionResult } from '@ruimte/contracts';
import { stoppable, windowSaved, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { canvasIdOf } from '@/extensions/host/project/canvas';
import { callScope, currentProjectId, RUN_STOPPED } from '@/extensions/host/project/scope';
import { extensionRequest } from '@/extensions/machine-request';
import { useDocument } from '@/state/document';
import { onDrawnChatShow } from '@/state/drawn-chat-shows';
import { fireAndForget } from '@/transport-api/transport';
import type * as PublicClient from '../../../../../../packages/extension/client';

type Piece = ExtensionResult<{ text: string }>;

function cancelledRun(): Piece {
    return { ok: false, error: { code: 'cancelled', message: RUN_STOPPED } };
}

/* A prompt with its context under it, as the machine hands it to the CLI. */
function promptOf(prompt: string, { context = [], provider }: PublicClient.AgentRunOptions = {}): { prompt: string; provider?: string } {
    return { prompt: [prompt, ...context].join('\n\n'), ...(provider === undefined ? {} : { provider }) };
}

export function agentsCalls({ id }: ProjectCallHost): WindowCalls<'agents'> {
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
            const { near, view, folder, hidden, prompt, provider, title, mode } = options;
            const { views, activeViewId } = useDocument.getState();
            const beside = near?.[0]?.id;
            const named = view?.id ?? (beside === undefined ? null : canvasIdOf(beside)) ?? activeViewId;
            // A chat in another project's folder is a view of that project, and one the extension draws stands on no canvas.
            const placed = folder === undefined && hidden !== true && named !== null && views.find((each) => each.id === named)?.kind === 'canvas';

            // The canvas and the node beside it may be ones only this window has so far.
            if (placed) {
                await windowSaved();
            }

            const { nodeId } = await extensionRequest(callScope().link, 'extension.agentStart', {
                id,
                projectId: currentProjectId(),
                ...(placed ? { viewId: named } : {}),
                ...(placed && beside !== undefined ? { beside } : {}),
                ...(provider === undefined ? {} : { provider }),
                ...(title === undefined ? {} : { title }),
                ...(prompt === undefined ? {} : { prompt }),
                // Without a mode of the extension's own, the chat starts in the one the person picked for new chats, as a chat they open does.
                mode: mode ?? readChatPreferences().runtimeMode,
                ...(folder === undefined ? {} : { folder }),
                ...(hidden === true ? { hidden: true } : {})
            });

            return { id: nodeId };
        }
    };
}

/* What of the agents only a window has: the pieces as they come, and a person who asks to see a chat it draws. */
export function agentAreas(host: ProjectCallHost): Pick<typeof PublicClient.agents, 'stream' | 'onShow'> {
    const { id, hold, reportFailure } = host;

    return {
        stream: (prompt, options) => streamed(host, prompt, options),
        // Stopped with the extension too, so a chat of one turned off opens as a view of its own again.
        onShow(listener) {
            const stop = onDrawnChatShow(id, (chatId) => {
                try {
                    listener({ id: chatId });
                } catch (e) {
                    reportFailure('agents.onShow')(e instanceof Error ? e.message : String(e));

                    throw e;
                }
            });

            hold(stop);

            return stop;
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
    hold(() => wake());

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
        signal?.removeEventListener('abort', abort);

        // A loop that broke off leaves no one to read the rest, so the process stops with it.
        if (!done && !stopped) {
            stopRun();
        }
    }
}
