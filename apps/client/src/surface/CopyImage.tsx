import { ContextMenu, Icon, IconButton, Menu } from '@adecore/ui';
import { Check, Copy } from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { copyImage } from '@/surface/copy-image';

const COPIED_MS = 2000;

/* `ContextMenu` draws a `Menu.Item` as its own, so the row fits either menu. */
export function CopyImageItem({ url }: { url: string }) {
    const { t } = useTranslation('panels');

    return (
        <Menu.Item onClick={() => void copyImage(url)}>
            <Icon icon={Copy} size={14} /> {t('file.image.copy')}
        </Menu.Item>
    );
}

export function CopyImageButton({ url }: { url: string | null }) {
    const { t } = useTranslation('panels');
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) {
            return;
        }
        const timer = setTimeout(() => setCopied(false), COPIED_MS);
        return () => clearTimeout(timer);
    }, [copied]);

    return (
        <IconButton
            icon={copied ? Check : Copy}
            size="sm"
            label={t('file.image.copy')}
            disabled={url === null}
            onClick={() => {
                if (url !== null) {
                    void copyImage(url).then(setCopied);
                }
            }}
        />
    );
}

/* The menu of a picture that stands on its own, with no file menu around it. */
export function ImageMenu({ url, children }: { url: string; children: ReactElement }) {
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger render={children} />
            <ContextMenu.Popup>
                <CopyImageItem url={url} />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}
