import { nodeSizeOf, type NodeKind, type NodeSize, type NodeSizes } from '@ruimte/contracts';
import { serverInfoOf } from '@/state/server';
import { currentEndpointId } from './current-endpoint';

/*
 * The sizes a person gave new nodes on a machine. A window shows one project on one machine, so
 * outside a render the machine is that of the workspace on screen.
 */
export function machineNodeSizes(): NodeSizes {
    return serverInfoOf(currentEndpointId()).nodeSizes;
}

export function defaultNodeSize(kind: NodeKind): NodeSize {
    return nodeSizeOf(machineNodeSizes(), kind);
}
