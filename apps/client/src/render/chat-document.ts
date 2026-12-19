import { absoluteOf, type ProjectNode } from '@ruimte/contracts';
import type { KindExportRequest } from '@/registry/export-kinds';
import { RenderError, type ChatDocument } from '@/render-port/render-port';
import { endpointOfNode } from '@/state/keys';
import { transportFor } from '@/transport';
import type { Transport } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { FILE_PADDING, staged } from './export-kinds';

/* Whether a chat runs on another machine than the one the call began on. */
export function chatRunsElsewhere(request: KindExportRequest, node: ProjectNode | null): boolean {
    return node !== null && endpointOfNode(node, request.endpointId) !== request.endpointId;
}

/*
 * The link to the machine a chat runs on: the one the call began on, or for a chat node on another machine that one's,
 * while this window is connected to it.
 */
function chatLink(request: KindExportRequest, node: ProjectNode | null): Pick<Transport, 'request' | 'connection'> {
    const endpointId = node === null ? request.endpointId : endpointOfNode(node, request.endpointId);

    if (endpointId === request.endpointId) {
        return request.link;
    }

    const link = transportFor(endpointId);

    if (link === null || link.status !== 'open') {
        throw new RenderError('unavailable', 'This chat runs on another machine, which this window is not connected to');
    }

    return link;
}

/*
 * A chat's thread as the machine of the chat keeps it (`extension.chatDocument`), never what a view of it has drawn: a
 * thread on screen holds only the turns in sight. With `tail`, its last items alone. A machine from before that request
 * answers `unavailable`.
 */
export async function readChatDocument(request: KindExportRequest, node: ProjectNode | null, chatId: string, tail?: number): Promise<ChatDocument> {
    const link = chatLink(request, node);

    if (!machineAnswers(link.connection, 'extension.chatDocument')) {
        throw new RenderError('unavailable', 'The machine of this chat cannot read it for an export; update Ruimte there');
    }

    return link.request('extension.chatDocument', { chatId, ...(tail === undefined ? {} : { tail }) });
}

/* What `chatExportKind` runs: a chat node or a chat view of its own, drawn as its thread (`ChatThread`). */
export async function exportChat(request: KindExportRequest): Promise<Uint8Array> {
    const { subject } = request;

    if (subject.from === 'nodes') {
        throw new RenderError('unavailable', 'Some nodes render as a canvas, never as a chat');
    }

    const node = subject.from === 'node' ? subject.node : null;
    const document = await readChatDocument(request, node, subject.from === 'node' ? subject.node.id : subject.view.id);
    const title = subject.from === 'node' ? subject.node.title : subject.view.name;

    request.between();

    return staged(
        request,
        { kind: 'chat', document, path: absoluteOf(request.within, 'chat.md'), elsewhere: chatRunsElsewhere(request, node) },
        title || undefined,
        {
            padding: FILE_PADDING
        }
    );
}
