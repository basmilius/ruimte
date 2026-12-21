import { IconButton } from '@adecore/ui';
import { Aperture } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { aimOfPage } from '@/capture/aims';
import { useCaptureAbility } from '@/capture/availability';
import { openCapturePicker } from '@/capture/picker-state';

/* In a page's bar: the picker with this page already chosen, its node on a canvas or its own view. */
export function CapturePageButton({ id, disabled }: { id: string; disabled: boolean }) {
    const { t } = useTranslation('canvas');
    const ability = useCaptureAbility();

    if (!ability.photo && !ability.video) {
        return null;
    }

    return (
        <IconButton
            icon={Aperture}
            size="sm"
            label={t('capture.page')}
            disabled={disabled}
            onClick={() => {
                const aim = aimOfPage(id);

                if (aim !== null) {
                    openCapturePicker(null, aim);
                }
            }}
        />
    );
}
