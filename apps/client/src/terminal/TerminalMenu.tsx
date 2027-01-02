import type { TerminalViewHandle } from '@adecore/terminal';
import { ContextMenu, copyText, EDIT_SHORTCUTS, Icon, isApplePlatform, Kbd, readClipboardText } from '@adecore/ui';
import { ClipboardPaste, Copy, Eraser, Link, MessageSquarePlus, Scan } from 'lucide-react';
import { useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { CLEAR_SHORTCUT, platformShortcut } from '@/surface/terminal-keymap';

interface TerminalMenuItemsProps {
    view: RefObject<TerminalViewHandle | null>;

    /* Whether the terminal held a selection when the menu opened. */
    selected: boolean;

    /* The address the pointer was on when the menu opened. */
    link: string | null;

    /* Left out for a terminal with no clear of its own, and the item with it. */
    onClear?: () => void;

    /* What was selected and where the item stood, in the page's pixels. Left out for a terminal no chat works with, such as a login. */
    onAddToChat?: (text: string, at: { x: number; y: number }) => void;
}

export function TerminalMenuItems({ view, selected, link, onClear, onAddToChat }: TerminalMenuItemsProps) {
    const { t } = useTranslation(['canvas', 'common', 'chat']);

    const paste = async (): Promise<void> => {
        const text = await readClipboardText();

        if (text !== '') {
            view.current?.paste(text);
        }
    };

    return (
        <>
            {/* xterm keeps its selection to itself, so this asks the terminal instead of the document.
                Off macOS Ctrl+C and Ctrl+A are the program's, so only paste names a key there. */}
            <ContextMenu.Item disabled={!selected} onClick={() => copyText(view.current?.selection() ?? '')}>
                <Icon icon={Copy} size={14} /> {t('common:action.copy')} {isApplePlatform() && <Kbd shortcut={EDIT_SHORTCUTS.copy} />}
            </ContextMenu.Item>
            {link !== null && (
                <ContextMenu.Item onClick={() => void copyText(link)}>
                    <Icon icon={Link} size={14} /> {t('terminal.links.copy')}
                </ContextMenu.Item>
            )}
            {onAddToChat !== undefined && (
                <ContextMenu.Item
                    disabled={!selected}
                    onClick={(event) => {
                        const { left, top } = event.currentTarget.getBoundingClientRect();
                        onAddToChat(view.current?.selection() ?? '', { x: left, y: top });
                    }}
                >
                    <Icon icon={MessageSquarePlus} size={14} /> {t('chat:selection.title')}
                </ContextMenu.Item>
            )}
            <ContextMenu.Item onClick={() => void paste()}>
                <Icon icon={ClipboardPaste} size={14} /> {t('edit.paste')} <Kbd shortcut={EDIT_SHORTCUTS.paste} />
            </ContextMenu.Item>
            <ContextMenu.Separator />
            <ContextMenu.Item onClick={() => view.current?.selectAll()}>
                <Icon icon={Scan} size={14} /> {t('common:action.selectAll')} {isApplePlatform() && <Kbd shortcut={EDIT_SHORTCUTS.selectAll} />}
            </ContextMenu.Item>
            {onClear !== undefined && (
                <>
                    <ContextMenu.Separator />
                    <ContextMenu.Item onClick={onClear}>
                        <Icon icon={Eraser} size={14} /> {t('menu.clear')} <Kbd shortcut={platformShortcut(CLEAR_SHORTCUT, isApplePlatform())} />
                    </ContextMenu.Item>
                </>
            )}
        </>
    );
}

interface TerminalMenuProps extends Omit<TerminalMenuItemsProps, 'selected' | 'link'> {
    /* The address under the pointer now, which the menu reads as it opens. */
    hoveredUrl: RefObject<string | null>;
    className?: string;
    children: ReactNode;
}

/* The menu of a terminal that is no node: a launch's output, a CLI's dialog. */
export function TerminalMenu({ view, hoveredUrl, onClear, onAddToChat, className, children }: TerminalMenuProps) {
    const [selected, setSelected] = useState(false);
    const [link, setLink] = useState<string | null>(null);

    return (
        <ContextMenu.Root
            onOpenChange={(open) => {
                setSelected(open && (view.current?.selection() ?? '') !== '');
                if (open) {
                    setLink(hoveredUrl.current);
                }
            }}
        >
            <ContextMenu.Trigger className={className}>{children}</ContextMenu.Trigger>
            <ContextMenu.Popup>
                <TerminalMenuItems view={view} selected={selected} link={link} onClear={onClear} onAddToChat={onAddToChat} />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}
