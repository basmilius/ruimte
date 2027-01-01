import { ContextMenu, copyText, Icon, TextMenu, type TextMenuProps } from '@adecore/ui';
import { Link } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CopyImageItem } from '@/surface/CopyImage';

interface DocumentTarget {
    /* The address of a link that leaves the app; a link to a file is a path and no address. */
    link: string | null;
    image: string | null;
}

const NOTHING: DocumentTarget = { link: null, image: null };

const OUTSIDE_LINK = /^(https?|mailto):/i;

function targetOf(element: Element): DocumentTarget {
    const href = element.closest('a[href]')?.getAttribute('href') ?? null;
    const image = element.closest('img')?.currentSrc || element.closest('img')?.src;

    return { link: href !== null && OUTSIDE_LINK.test(href) ? href : null, image: image || null };
}

/* The menu of a text, with what the link or the picture under the pointer offers. */
export function DocumentTextMenu({ items, onContextMenu, ...rest }: TextMenuProps) {
    const { t } = useTranslation('panels');
    const [{ link, image }, setTarget] = useState(NOTHING);
    const own = (link !== null || image !== null) && (
        <>
            {link !== null && (
                <ContextMenu.Item onClick={() => void copyText(link)}>
                    <Icon icon={Link} size={14} /> {t('file.menu.copyLink')}
                </ContextMenu.Item>
            )}
            {image !== null && <CopyImageItem url={image} />}
            {items !== undefined && <ContextMenu.Separator />}
        </>
    );

    return (
        <TextMenu
            {...rest}
            items={
                own === false ? (
                    items
                ) : (
                    <>
                        {own}
                        {items}
                    </>
                )
            }
            onContextMenu={(event) => {
                onContextMenu?.(event);
                setTarget(event.target instanceof Element ? targetOf(event.target) : NOTHING);
            }}
        />
    );
}
