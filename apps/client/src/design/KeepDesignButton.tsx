import { Button, Icon } from '@adecore/ui';
import { SwatchBook } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { KeepDesign } from '@/design/design-agent';

/* Keeps the design of a design agent as a view of the project, or goes to the view once it is one. */
export function KeepDesignButton({ keep, onKept }: { keep: KeepDesign; onKept?: () => void }) {
    const { t } = useTranslation('shell');

    const press = async (): Promise<void> => {
        if (await keep.run()) {
            onKept?.();
        }
    };

    return (
        <Button size="sm" variant="ghost" disabled={keep.busy} onClick={() => void press()}>
            <Icon icon={SwatchBook} size={14} />
            {keep.kept ? t('design.card.kept') : t('design.card.keep')}
        </Button>
    );
}
