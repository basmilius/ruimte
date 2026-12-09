import { useChatRow } from '@adecore/agents-react/state';
import { ErrorBoundary, LazyBoundary, lazyNamed } from '@adecore/ui';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useRemoteNodeState } from '@/canvas/remote-node-state';
import { useUntakenTask } from '@/canvas/remote-wait';
import { forgetBackgroundBeside, useBackgroundBeside } from '@/chat/background/background-beside-state';
import { workflowCandidates } from '@/chat/workflow/beside-workflows';
import { besideKey, forgetWorkflowBeside } from '@/chat/workflow/workflow-beside-state';
import { useCanvas, type CanvasNode } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpoints } from '@/state/endpoints';
import { useWorkspace } from '@/workspace/connections';
import { NodeMachineScope } from '@/workspace/node-machine';

const RoutineBeside = lazyNamed(() => import('@/routines/RoutineBeside'), 'RoutineBeside');
const DesignBeside = lazyNamed(() => import('@/design/DesignNode'), 'DesignBeside');
const WorkflowBeside = lazyNamed(() => import('@/chat/workflow/WorkflowBeside'), 'WorkflowBeside');
const BackgroundBeside = lazyNamed(() => import('@/chat/background/BackgroundBeside'), 'BackgroundBeside');

interface DerivedOwner {
    readonly id: string;
    readonly kind: 'routine' | 'design' | 'chat';
    readonly machine: string | undefined;
}

function derivedOwnersKey(nodes: Readonly<Record<string, CanvasNode>>, hidden: ReadonlySet<string>): string {
    const parts: string[] = [];

    for (const id in nodes) {
        if (!Object.hasOwn(nodes, id) || hidden.has(id)) {
            continue;
        }

        const node = nodes[id]!;

        if (node.kind === 'routine' || node.kind === 'design') {
            parts.push(`${node.id}\t${node.kind}`);
        } else if (node.kind === 'chat') {
            parts.push(node.machine === undefined ? `${node.id}\tchat` : `${node.id}\tchat\t${node.machine}`);
        }
    }

    return parts.join('\n');
}

function parseDerivedOwners(key: string): DerivedOwner[] {
    if (key === '') {
        return [];
    }

    return key.split('\n').map((entry) => {
        const [id, kind, machine] = entry.split('\t');

        return { id: id!, kind: kind as DerivedOwner['kind'], machine };
    });
}

function nodeIdsKeyOf(nodes: Readonly<Record<string, CanvasNode>>): string {
    return Object.keys(nodes).join('\n');
}

/*
 * What the canvas draws beside a node from that node's data, never stored and never a node in the
 * store: a routine's runs and its Output, the pages of a design and the workflow a chat runs. They
 * follow the node, so selection, lines a person draws and layouts never see them (`DerivedSet`,
 * `derivedOwnerOf`); the minimap, the resize handles and the keys know them only through `derivedCards`.
 */
export function DerivedCards({ stacking }: { stacking: Readonly<Record<string, number>> }) {
    const { t } = useTranslation('canvas');
    const ownersKey = useCanvas((s) => derivedOwnersKey(s.nodes, s.hidden));
    const nodeIdsKey = useCanvas((s) => nodeIdsKeyOf(s.nodes));
    const viewId = useCanvas((s) => s.viewId);
    const owners = parseDerivedOwners(ownersKey);

    // What a window chose beside a chat node goes with the node; a hidden one keeps it for when its group opens.
    useEffect(() => {
        const present = new Set(nodeIdsKey === '' ? [] : nodeIdsKey.split('\n'));
        const gone = (key: string): boolean => {
            const [, view, node] = key.split('\n');

            return view === viewId && !present.has(node ?? '');
        };

        forgetWorkflowBeside(gone);
        forgetBackgroundBeside(gone);
    }, [nodeIdsKey, viewId]);

    return owners.map((owner) => (
        <ErrorBoundary key={owner.id} label={t('node.failed')} compact>
            <LazyBoundary>
                {owner.kind === 'routine' ? (
                    <RoutineBeside id={owner.id} z={stacking[owner.id] ?? 1} />
                ) : owner.kind === 'design' ? (
                    <DesignBeside id={owner.id} z={stacking[owner.id] ?? 1} />
                ) : (
                    <NodeMachineScope machine={owner.machine}>
                        <ChatBeside id={owner.id} machine={owner.machine} z={stacking[owner.id] ?? 1} />
                    </NodeMachineScope>
                )}
            </LazyBoundary>
        </ErrorBoundary>
    ));
}

/*
 * A chat node's workflow, read from the machine the node runs on. `NodeMachineScope` falls back to the
 * workspace's own machine for one this client does not know, so such a node, one whose machine refuses
 * it and one whose chat was not started there draw nothing rather than another machine's chat. A known
 * machine that is only away keeps the cards, which then say they are not up to date.
 */
function ChatBeside({ id, machine, z }: { id: string; machine: string | undefined; z: number }) {
    const workspaceId = useWorkspace()?.connection.endpointId;
    const remote = useRemoteNodeState(machine, workspaceId);
    const known = useEndpoints((s) => machine === undefined || s.endpoints.some((row) => row.id === machine || row.daemonId === machine));
    const unstarted = useUntakenTask(id, machine);
    const viewId = useCanvas((s) => s.viewId);
    // Asked here, before the cards' chunks, so a canvas whose chats run no workflow and show no command never loads them.
    const runsWorkflow = useChatRow(id, (row) => row !== undefined && workflowCandidates(row).length > 0);
    const showsCommands = useBackgroundBeside(besideKey(useEndpointId(), viewId ?? '', id)).length > 0;

    if (!runsWorkflow && !showsCommands) {
        return null;
    }

    if (machine !== undefined && (!known || remote === 'unlinked' || remote === 'too-old' || unstarted !== null)) {
        return null;
    }

    return (
        <>
            {runsWorkflow && <WorkflowBeside id={id} z={z} />}
            {showsCommands && <BackgroundBeside id={id} z={z} />}
        </>
    );
}
