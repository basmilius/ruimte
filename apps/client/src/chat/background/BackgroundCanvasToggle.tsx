import type { BackgroundCommandSlotProps } from '@adecore/agents-react';
import { IconButton } from '@adecore/ui';
import { Pin, PinOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { hideBackgroundBeside, showBackgroundBeside, useBackgroundBeside } from '@/chat/background/background-beside-state';
import { besideKey } from '@/chat/workflow/workflow-beside-state';
import { useCanvas } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';

/* Puts an opened background command beside its chat node on the open canvas, or takes it away; nothing for a chat that is no node there. */
export function BackgroundCanvasToggle({ chatId, task }: BackgroundCommandSlotProps) {
    const { t } = useTranslation('canvas');
    const onCanvas = useCanvas((s) => s.nodes[chatId]?.kind === 'chat');
    const viewId = useCanvas((s) => s.viewId);
    const key = besideKey(useEndpointId(), viewId ?? '', chatId);
    const shown = useBackgroundBeside(key).some((card) => card.id === task.id);

    if (!onCanvas || viewId === null) {
        return null;
    }

    return (
        <IconButton
            icon={shown ? PinOff : Pin}
            size="xs"
            label={shown ? t('backgroundBeside.hide') : t('backgroundBeside.show')}
            onClick={() => (shown ? hideBackgroundBeside(key, task.id) : showBackgroundBeside(key, task))}
        />
    );
}
