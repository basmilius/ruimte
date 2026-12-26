import { CodedError } from '@adecore/agents';
import { encodePeerPieceReply, type PeerBundleReadResult, type PeerPieceHeader } from '@ruimte/contracts';
import { BinaryReply } from '../../dispatcher.ts';
import type { PeerLinks } from '../../projects/peer-links.ts';
import type { ClientConnection } from '../../wire.ts';

/*
 * The machine behind this client, once a person here linked a project to it. Every `peer.*` request starts with
 * this: being let in as a peer grants nothing, and without a link the machine gets `peer-not-linked`.
 * A client that is no peer is refused here too: the dispatcher lets it through.
 */
export function requirePeerLinks(client: ClientConnection, links: Pick<PeerLinks, 'list'>): string {
    const machineId = client.access?.peer?.machineId;

    if (machineId === undefined || !links.list().some((link) => link.machineId === machineId)) {
        throw new CodedError('peer-not-linked', 'No project here is linked to this machine');
    }

    return machineId;
}

/* A piece of a file as the machine asked for it: binary where both ends can, else base64 beside the header. */
export function pieceReply(
    client: ClientConnection,
    binary: boolean | undefined,
    { bytes, ...header }: PeerPieceHeader & { bytes: Uint8Array }
): BinaryReply | PeerBundleReadResult {
    if (binary === true && client.sendBinary) {
        return new BinaryReply((id) => encodePeerPieceReply(id, header, bytes));
    }

    return { ...header, data: Buffer.from(bytes).toString('base64') };
}
