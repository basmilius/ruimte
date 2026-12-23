import { windowSaved, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { besideNode, canvasInFront, createdNode } from '@/extensions/host/project/canvas';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { readNodeText } from '@/extensions/host/project/threads';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import { machineAnswers } from '@/transport/features';

export function terminalsCalls({ id }: ProjectCallHost): WindowCalls<'terminals'> {
    return {
        'terminals.read': (terminal) => readNodeText(id, terminal.id, 'terminal'),
        // The machine makes and starts it, and writes down that this extension opened it: that record is what `write` goes by.
        'terminals.open': async (options = {}) => {
            const { near, command, profile, title, cwd } = options;
            const beside = near?.[0]?.id;
            const canvas = canvasInFront();
            const { link } = callScope();

            if (!machineAnswers(link.connection, 'extension.terminalOpen')) {
                if (profile !== undefined || command !== undefined) {
                    throw new Refused('unavailable', 'This machine starts no terminal with a profile or a command');
                }

                return createdNode(
                    canvas.addNode('terminal', besideNode(canvas, beside), { ...(title === undefined ? {} : { title }), ...(cwd === undefined ? {} : { cwd }) })
                );
            }

            // The canvas and the node beside it may be ones only this window has so far.
            await windowSaved();

            const { nodeId } = await extensionRequest(link, 'extension.terminalOpen', {
                id,
                projectId: currentProjectId(),
                ...(canvas.viewId === null ? {} : { viewId: canvas.viewId }),
                ...(beside === undefined ? {} : { beside }),
                ...(command === undefined ? {} : { command }),
                ...(profile === undefined ? {} : { profile }),
                ...(title === undefined ? {} : { title }),
                ...(cwd === undefined ? {} : { cwd })
            });

            return { id: nodeId };
        },
        'terminals.write': async (terminal, text) => {
            await extensionRequest(callScope().link, 'extension.terminalWrite', { id, nodeId: terminal.id, text });
        }
    };
}
