import { Icon, Tooltip } from '@adecore/ui';
import { CircleCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// The camera clears unseen state, so this mark is not another button for the same action.
export function UnseenMark() {
    const { t } = useTranslation();
    return (
        <Tooltip label={t('unseen')}>
            <span className="inline-flex shrink-0 items-center text-status-idle">
                <Icon icon={CircleCheck} size={12} />
            </span>
        </Tooltip>
    );
}
