import { extensionCallSignal, extensionProjectCalls, parseExtensionProjectArgs, type ExtensionProjectCall } from '@ruimte/contracts';
import { agentAreas, agentsCalls } from '@/extensions/host/project/agents';
import { callMachine, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { canvasAreas, canvasCalls } from '@/extensions/host/project/canvas';
import { chatsCalls } from '@/extensions/host/project/chats';
import { contextCalls } from '@/extensions/host/project/context';
import { databaseCalls } from '@/extensions/host/project/database';
import { fileAreas, filesCalls } from '@/extensions/host/project/files';
import { gitCalls } from '@/extensions/host/project/git';
import { diagramsCalls, drawingsCalls } from '@/extensions/host/project/sheets';
import { terminalsCalls } from '@/extensions/host/project/terminals';
import { viewAreas, viewsCalls } from '@/extensions/host/project/views';
import type * as PublicClient from '../../../../../../packages/extension/client';

type ProjectAreas = Pick<typeof PublicClient, keyof PublicClient.ProjectApi>;

/*
 * The areas of `ProjectApi` for the project in front, made from the one list of its calls. Each is held to its permission and its
 * arguments, answered by this window where it has a handler of its own and by the machine where it has none.
 */
export function projectAreas(host: ProjectCallHost): ProjectAreas {
    const own: WindowCalls = {
        ...filesCalls(host),
        ...gitCalls(),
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
            const parsed = parseExtensionProjectArgs(call, args);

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
        views: { ...areas.views, ...viewAreas(host) },
        agents: { ...areas.agents, ...agentAreas(host) },
        canvas: { ...areas.canvas, ...canvasAreas(host) }
        // Built from the list that `ProjectApi` types, so its keys are those of the type.
    } as unknown as ProjectAreas;
}

/* A run the window starts itself takes its signal as an argument of its own, past the options. */
function withSignal(call: ExtensionProjectCall, args: unknown[], signal: AbortSignal | undefined): unknown[] {
    return call === 'agents.run' ? [args[0], args[1], signal] : args;
}
