import { windowSaved, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { agentCanvasId, besideNode, createdNode, onScreen } from '@/extensions/host/project/canvas';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { readTerminal } from '@/extensions/host/project/threads';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import { machineAnswers } from '@/transport/features';

export function terminalsCalls({ id }: ProjectCallHost): WindowCalls<'terminals'> {
    return {
        'terminals.read': (terminal) => readTerminal(id, terminal),
        // The machine makes and starts it, and writes down that this extension opened it: that record is what `write` goes by.
        'terminals.open': async (options = {}) => {
            const { beside, command, profile, title, cwd } = options;
            const viewId = agentCanvasId(beside === undefined ? {} : { beside });
            const { link } = callScope();

            if (!machineAnswers(link.connection, 'extension.terminalOpen')) {
                if (profile !== undefined || command !== undefined) {
                    throw new Refused('unavailable', 'This machine starts no terminal with a profile or a command');
                }

                const canvas = viewId === null ? null : onScreen(viewId);

                // An older machine leaves the terminal to this window, which makes one only on a canvas it shows.
                if (canvas === null) {
                    throw new Refused('unavailable', 'This machine opens a terminal only on a canvas on screen');
                }

                return createdNode(
                    canvas.addNode('terminal', besideNode(canvas, beside?.id), {
                        ...(title === undefined ? {} : { title }),
                        ...(cwd === undefined ? {} : { cwd })
                    })
                );
            }

            // The canvas and the node beside it may be ones only this window has so far.
            await windowSaved();

            const { nodeId } = await extensionRequest(link, 'extension.terminalOpen', {
                id,
                projectId: currentProjectId(),
                ...(viewId === null ? {} : { viewId }),
                ...(beside === undefined ? {} : { beside: beside.id }),
                ...(command === undefined ? {} : { command }),
                ...(profile === undefined ? {} : { profile }),
                ...(title === undefined ? {} : { title }),
                ...(cwd === undefined ? {} : { cwd })
            });

            return { id: nodeId };
        }
    };
}
