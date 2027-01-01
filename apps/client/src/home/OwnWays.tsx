import { Button, Icon } from '@adecore/ui';
import clsx from 'clsx';
import { Container, FolderOpen, LogIn, MessageSquarePlus, MessagesSquare, MonitorSmartphone, type LucideIcon } from 'lucide-react';
import { type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SignInButtons } from '@/machine-ui/SignInButtons';
import { useMachineIcon } from '@/machines/machine-icon';
import { nameOf, type MachineEntry } from '@/machines/machine-list';
import { MachineGlyph } from '@/machines/MachineGlyph';
import { OtherMachine } from '@/machines/OtherMachine';
import { useKeptMachineEntries } from '@/machines/use-machine-entries';
import { linkDot, linkHint, machineLink } from '@/palette/palette-browse';
import { newChat } from '@/project/new-chat';
import { openProjectClickAction } from '@/project/open-actions';
import { usePulsarAccount } from '@/pulsar/account';
import { ICON_SLOT } from '@/sidebar/AgentRow';
import { useUi } from '@/state/ui';
import { RowKbd } from '@/surface/RowKbd';
import { useEndpointConnection } from '@/transport/status';
import { FoldingSection } from './FoldingSection';
import { ROW } from './row-style';
import { addMachineDialog, openInContainer, useWays } from './ways';

function Way({
    icon,
    label,
    endpointId,
    row,
    disabled,
    onClick
}: {
    icon: LucideIcon;
    label: string;
    /* The machine it is on, where that is not this one. */
    endpointId?: string;
    row?: 'chat-new';
    disabled: boolean;
    onClick(event: MouseEvent<HTMLElement>): void;
}) {
    return (
        <Button className={ROW} disabled={disabled} onClick={onClick}>
            <span className={clsx(ICON_SLOT, 'text-text-muted')}>
                <Icon icon={icon} size={14} />
            </span>
            <span className="min-w-0 truncate">{label}</span>
            <span className="grow" />
            {endpointId !== undefined && <OtherMachine endpointId={endpointId} />}
            {row !== undefined && <RowKbd row={row} variant="inline" />}
        </Button>
    );
}

/* Signing in, as a card with the buttons of every provider: one click would have to guess which. */
export function SignInCard({ description }: { description: string }) {
    const { t } = useTranslation('shell');
    const notice = usePulsarAccount((state) => state.notice);
    const error = usePulsarAccount((state) => state.error);

    return (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-raised px-3 py-3">
            <span className="flex items-center gap-3">
                <Icon icon={LogIn} size={16} className="shrink-0 text-text-muted" />
                <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium text-text">{t('start.signIn')}</span>
                    <span className={clsx('text-xs', error ? 'text-status-error' : 'text-text-muted')} role={error ? 'alert' : undefined}>
                        {notice ?? error ?? description}
                    </span>
                </span>
            </span>
            <SignInButtons />
        </div>
    );
}

function MachineRow({ entry }: { entry: MachineEntry }) {
    const endpointId = entry.endpoint?.id ?? entry.id;
    const link = machineLink(entry, useEndpointConnection(endpointId));
    const icon = useMachineIcon(entry);
    const hint = linkHint(link);

    return (
        <Button className={ROW} onClick={() => useUi.getState().openFolderBrowser(endpointId)}>
            <span className={clsx(ICON_SLOT, 'text-text-muted')}>
                <MachineGlyph icon={icon} size={14} />
            </span>
            <span className="min-w-0 truncate">{nameOf(entry)}</span>
            <span className="grow" />
            {hint && <span className={clsx('min-w-0 truncate text-xs', link.kind === 'failed' ? 'text-status-error' : 'text-text-faint')}>{hint}</span>}
            <span className={clsx('size-1.5 shrink-0 rounded-full', linkDot(link))} />
        </Button>
    );
}

/*
 * The machines and the ways to start, which stay in reach whatever the rest of Home holds. Only beside an empty page,
 * which shows the ways to start itself, are those left out here.
 */
export function OwnWays({ startsOnPage }: { startsOnPage: boolean }) {
    const { t } = useTranslation(['home', 'shell']);
    const { before, offersSignIn, offersChat, offersContainer, chats } = useWays();
    const machines = useKeptMachineEntries();
    const waits = before !== null;

    return (
        <>
            {(!startsOnPage || chats.length > 0) && (
                <FoldingSection id="start" label={t('shell:start.start')}>
                    {!startsOnPage && (
                        <Way
                            icon={FolderOpen}
                            label={t('shell:projectMenu.openFolder')}
                            disabled={waits}
                            onClick={() => useUi.getState().openFolderBrowser()}
                        />
                    )}
                    {!startsOnPage && offersChat && (
                        <Way icon={MessageSquarePlus} label={t('shell:chats.newChat')} row="chat-new" disabled={waits} onClick={newChat} />
                    )}
                    {chats.map((row) => (
                        <Way
                            key={row.endpointId}
                            icon={MessagesSquare}
                            label={t('shell:chats.name')}
                            endpointId={row.endpointId}
                            disabled={waits}
                            onClick={(event) => openProjectClickAction(event, row.endpointId, row.summary.projectId)}
                        />
                    ))}
                    {!startsOnPage && (
                        <Way icon={MonitorSmartphone} label={t('shell:start.connectMachine')} disabled={waits} onClick={() => addMachineDialog.set('add')} />
                    )}
                    {!startsOnPage && offersContainer && (
                        <Way icon={Container} label={t('shell:start.devcontainer')} disabled={waits} onClick={openInContainer} />
                    )}
                </FoldingSection>
            )}
            {!waits && machines.length !== 1 && (
                <FoldingSection id="machines" beginsFolded={machines.length > 0} label={t('shell:start.machines')}>
                    {machines.length === 0 && <p className="px-2 text-xs text-text-muted">{t('shell:start.noMachines')}</p>}
                    {machines.map((entry) => (
                        <MachineRow key={entry.id} entry={entry} />
                    ))}
                </FoldingSection>
            )}
            {offersSignIn && <SignInCard description={t('shell:start.reachMachines')} />}
        </>
    );
}
