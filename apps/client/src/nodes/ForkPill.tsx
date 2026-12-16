import { forkPointOf } from '@adecore/agents-react/chat';
import { useChatRow, useChats, type ChatThreadInfo } from '@adecore/agents-react/state';
import { Icon, Pill, Tooltip } from '@adecore/ui';
import { formatDayClock } from '@adecore/ui/format';
import { GitFork } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useChatPlace } from '@/project/use-chat-place';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';

function ForkPillContent({ chatId, forkOf }: { chatId: string; forkOf: NonNullable<ChatThreadInfo['forkOf']> }) {
    const { t } = useTranslation('chat');
    const turn = useChatRow(chatId, (row) => {
        const point = row ? forkPointOf(row.structure, row.order, forkOf.turnId, row.history === undefined) : null;

        return point?.counted ? point.number : null;
    });
    const original = useChatPlace(forkOf.chatId);
    const at = formatDayClock(forkOf.at);
    const when = turn === null ? t('fork.pill.when', { at }) : t('fork.pill.whenTurn', { at, turn });
    const icon = <Icon icon={GitFork} size={12} />;

    if (original.title === null) {
        return (
            <Tooltip label={t('fork.pill.orphaned', { when })}>
                <Pill icon={icon}>{t('fork.pill.label')}</Pill>
            </Tooltip>
        );
    }

    return (
        <Tooltip label={when}>
            <Pill icon={icon} className="max-w-48" onClick={original.go}>
                <span className="truncate">{t('fork.pill.of', { title: original.title })}</span>
            </Pill>
        </Tooltip>
    );
}

/*
 * Where a forked chat came from, in its node's header or its view's toolbar. Pressing it leads back
 * to the original: the camera to a node on this canvas, over to the canvas of a node elsewhere, or
 * the original's own view.
 */
export function ForkPill({ chatId }: { chatId: string }) {
    const endpointId = useEndpointId();
    const forkOf = useChats((s) => s.statusByKey[endpointKey(endpointId, chatId)]?.info.forkOf);

    if (!forkOf) {
        return null;
    }

    return <ForkPillContent chatId={chatId} forkOf={forkOf} />;
}
