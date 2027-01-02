import { extensionCallSignal, extensionProjectCalls, parseExtensionProjectArgs, type ExtensionProjectCall } from '@ruimte/contracts';
import { heldCopy } from '@/extensions/host/held-copy';
import { agentAreas, agentsCalls } from '@/extensions/host/project/agents';
import { artifactAreas } from '@/extensions/host/project/artifacts';
import { callMachine, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { canvasAreas, canvasCalls } from '@/extensions/host/project/canvas';
import { chatsCalls } from '@/extensions/host/project/chats';
import { contextCalls } from '@/extensions/host/project/context';
import { databaseCalls } from '@/extensions/host/project/database';
import { fileAreas, filesCalls } from '@/extensions/host/project/files';
import { gitAreas } from '@/extensions/host/project/git';
import { diagramsCalls, drawingsCalls } from '@/extensions/host/project/sheets';
import { terminalsCalls } from '@/extensions/host/project/terminals';
import { viewAreas, viewsCalls } from '@/extensions/host/project/views';
import { Refused } from '@/extensions/host/refused';
import { useProject } from '@/state/project';
import type * as PublicClient from '../../../../../../packages/extension/client';

type ProjectAreas = PublicClient.ClientProjectApi;

/*
 * The areas of `ProjectApi` for the project in front, made from the one list of its calls. Each is held to its permission and its
 * arguments, answered by this window where it has a handler of its own and by the machine where it has none.
 */
export function projectAreas(host: ProjectCallHost): ProjectAreas {
    const own: WindowCalls = {
        ...filesCalls(host),
        ...canvasCalls(host),
        ...viewsCalls(host),
        ...drawingsCalls(host),
        ...diagramsCalls(host),
        ...chatsCalls(host),
        ...agentsCalls(host),
        ...terminalsCalls(host),
        ...databaseCalls(host),
        ...contextCalls(host)
    };
    const areas = extensionProjectCalls((name, given) => {
        const call = name as ExtensionProjectCall;

        return host.settle(call, () => {
            const { args, signal } = extensionCallSignal(given);
            const parsed = parseExtensionProjectArgs(call, heldCopy(args));

            if (!parsed.ok) {
                throw new TypeError(parsed.message);
            }

            const answer = own[call] as ((...values: unknown[]) => unknown) | undefined;

            return answer === undefined ? callMachine(host.id, call, parsed.args, signal) : answer(...withSignal(call, parsed.args, signal));
        });
    });

    return {
        ...areas,
        files: { ...areas.files, ...fileAreas(host) },
        git: { ...areas.git, ...gitAreas(host) },
        artifacts: { ...areas.artifacts, ...artifactAreas(host) },
        views: { ...areas.views, ...viewAreas(host) },
        agents: { ...areas.agents, ...agentAreas(host) },
        canvas: { ...areas.canvas, ...canvasAreas(host) }
        // Built from the list that `ProjectApi` types, so its keys are those of the type.
    } as unknown as ProjectAreas;
}

/* The areas of one project, each call of them refused, before anything of it is done, once another is in front. */
export function projectAreasOf(host: ProjectCallHost, projectId: string): ProjectAreas {
    const assertInFront = (): void => {
        if (useProject.getState().current?.projectId !== projectId) {
            throw new Refused('unavailable', 'That project is no longer in front');
        }
    };

    return projectAreas({
        ...host,
        settle: (what, run) =>
            host.settle(what, () => {
                assertInFront();

                return run();
            }),
        attempt: (what, run) =>
            host.attempt(what, () => {
                assertInFront();

                return run();
            }),
        // Between the steps of a call too, and what has no Result to answer does nothing.
        assertLive() {
            host.assertLive();
            assertInFront();
        },
        whileLive: (run) =>
            host.whileLive((...args) => {
                if (useProject.getState().current?.projectId === projectId) {
                    run(...args);
                }
            })
    });
}

/* A run the window starts itself takes its signal as an argument of its own, past the options. */
function withSignal(call: ExtensionProjectCall, args: unknown[], signal: AbortSignal | undefined): unknown[] {
    return call === 'agents.run' ? [args[0], args[1], signal] : args;
}
