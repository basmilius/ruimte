import { ContextMenu, Icon } from '@adecore/ui';
import { Camera, Video } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCaptureAbility } from '@/capture/availability';
import { isRecording } from '@/capture/flow';
import { openCapturePicker } from '@/capture/picker-state';
import type { CaptureAim } from '@/capture/types';

/* Take screenshot and Record in a node's menu: each opens the picker with this node already chosen. No key is shown,
   since the keys open the picker without one. */
export function CaptureMenuItems({ aim }: { aim: CaptureAim }) {
    const { t } = useTranslation('canvas');
    const ability = useCaptureAbility();

    return (
        <>
            {ability.screenshot && (
                <ContextMenu.Item onClick={() => openCapturePicker('screenshot', aim)}>
                    <Icon icon={Camera} size={14} /> {t('capture.screenshot')}
                </ContextMenu.Item>
            )}
            {ability.video && (
                <ContextMenu.Item disabled={isRecording()} onClick={() => openCapturePicker('video', aim)}>
                    <Icon icon={Video} size={14} /> {t('capture.record')}
                </ContextMenu.Item>
            )}
        </>
    );
}
