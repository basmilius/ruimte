import { Icon, IconButton, Menu } from '@adecore/ui';
import clsx from 'clsx';
import { Pause, Play, Square, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cursorColor, indicatorLook, useNodeComputerSession, type IndicatorAction } from '@/computer/indicator';
import { pressComputer } from '@/computer/press';
import { useEndpointId } from '@/state/current-endpoint';
import { localEndpointLabel, useEndpointLabel } from '@/state/endpoints';
import { useProject } from '@/state/project';

const ACTION_ICONS: Record<IndicatorAction, LucideIcon> = {
    pause: Pause,
    resume: Play,
    stop: Square
};

/*
 * The arrow of the helper's phantom cursor (`PhantomForms.swift`, on its 24 by 24 box), drawn here
 * instead of a Lucide icon so the node wears the very mark the person sees moving on the screen.
 */
function CursorMark() {
    return (
        <svg viewBox="0 0 24 24" width={14} height={14} aria-hidden>
            <path d="M4 3.5L20.5 10.5L13.5 13.5L10.5 20.5Z" fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
        </svg>
    );
}

/* In the header of the chat or terminal whose agent operates an app on the Mac right now; a click offers what the menu bar item on the Mac offers. */
export function ComputerIndicator({ nodeId }: { nodeId: string }) {
    const { t } = useTranslation('computer');
    const endpointId = useEndpointId();
    const mode = useNodeComputerSession(endpointId, nodeId);
    const color = useProject((s) => s.current?.color ?? null);
    const machine = useEndpointLabel(endpointId) ?? localEndpointLabel();
    if (mode === null) {
        return null;
    }
    const look = indicatorLook(mode, machine);
    return (
        <Menu.Root>
            <IconButton
                render={<Menu.Trigger />}
                label={look.label}
                size="sm"
                className={clsx('data-[popup-open]:bg-surface-active', look.tone === 'muted' && 'text-text-muted')}
                style={look.tone === 'project' ? { color: cursorColor(color) } : undefined}
            >
                <CursorMark />
            </IconButton>
            <Menu.Popup align="end">
                {look.actions.map((action) => (
                    <Menu.Item key={action} onClick={() => pressComputer(endpointId, nodeId, action)}>
                        <Icon icon={ACTION_ICONS[action]} size={14} />
                        {t(`indicator.${action}`)}
                    </Menu.Item>
                ))}
            </Menu.Popup>
        </Menu.Root>
    );
}
