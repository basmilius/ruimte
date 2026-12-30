import { ChatHostProvider } from '@adecore/agents-react';
import { Button } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { useAskingNode } from '@/attention/asking-node';
import { WaitingPrompt } from '@/attention/NeedsYouCard';
import { WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { machineIn } from '@/workspace/connections';
import { HeldTasks } from './HeldTasks';
import type { HomeRow } from './own-rows';
import { openRow, targetOf } from './row-target';

/* What one agent asks, answered on the machine it runs on without opening its project. */
export function WaitingAnswer({ row, onFocusEmpty }: { row: HomeRow; onFocusEmpty(): void }) {
    const { t } = useTranslation('shell');
    const { node } = row.entry;
    const own = { endpointId: node.endpointId ?? row.entry.endpointId, node };
    const child = useAskingNode(own.endpointId, node);
    // The tasks are those of the chat itself, also while an agent under it asks something.
    const asking = row.held === undefined ? child : own;
    const machine = machineIn(
        useEndpoints((state) => state.endpoints),
        asking.endpointId
    );
    const onOpen = targetOf(row) === null ? undefined : () => openRow(row);

    // A routine that runs a command or a launch has no chat to answer in.
    if (node.run?.answers === false) {
        return <div className="p-3">{onOpen && <Button onClick={onOpen}>{t('attention.openRoutine')}</Button>}</div>;
    }

    if (machine === null) {
        return null;
    }

    return (
        <ChatHostProvider host={WORKSPACE_CHAT_HOST}>
            <ConnectionProvider connection={machine}>
                {row.held !== undefined ? (
                    <HeldTasks endpointId={asking.endpointId} chatId={asking.node.id} tasks={row.held} />
                ) : (
                    <WaitingPrompt
                        // A replaced chat keeps its card while another agent under it is the one that asks.
                        key={endpointKey(asking.endpointId, asking.node.id)}
                        endpointId={asking.endpointId}
                        node={asking.node}
                        onOpen={onOpen}
                        onFocusEmpty={onFocusEmpty}
                        heading={false}
                        readsItself
                        preferredKind={node.status === 'needs-you' ? node.wait?.kind : undefined}
                    />
                )}
            </ConnectionProvider>
        </ChatHostProvider>
    );
}
