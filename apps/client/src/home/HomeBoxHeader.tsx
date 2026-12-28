import { Icon, IconButton, Menu } from '@adecore/ui';
import type { HomeDeviceEntry, HomeState } from '@ruimte/contracts';
import { ChevronDown, MessagesSquare, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MachineGlyph } from '@/machines/MachineGlyph';
import { useHome } from '@/state/home';
import { useServers } from '@/state/server';
import { useMachineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';
import { conversationDialog } from './conversation';
import { useHomeMachine } from './home-machine';
import { useKeptHome } from './pages';
import { forgetDeviceDialog, takeOver } from './take-over';

/* A device without a page has nothing to copy, and can still be removed. */
function DeviceItems({ endpointId, state }: { endpointId: string; state: HomeState }) {
    const { t } = useTranslation('home');
    const others = state.devices.filter((device) => device.id !== state.deviceId);

    if (others.length === 0) {
        return null;
    }

    const row = (device: HomeDeviceEntry) => (
        <Menu.Row key={device.id} aria-label={device.name}>
            <Menu.Item disabled={device.updatedAt === null} onClick={() => takeOver(endpointId, state, device)}>
                <span className="min-w-0 truncate">{device.name}</span>
                {device.updatedAt === null && <Menu.Hint>{t('take.empty')}</Menu.Hint>}
            </Menu.Item>
            <Menu.RowAction icon={Trash2} label={t('forget.action', { device: device.name })} onClick={() => forgetDeviceDialog.set({ endpointId, device })} />
        </Menu.Row>
    );

    return (
        <>
            <Menu.Separator />
            <Menu.Group>
                <Menu.GroupLabel>{t('take.useHomeOf')}</Menu.GroupLabel>
                {others.map(row)}
            </Menu.Group>
        </>
    );
}

/* The machine that keeps this Home, at the top of the prompt box, with what a person changes about it. */
export function HomeBoxHeader() {
    const { t } = useTranslation('home');
    const { machine, machines } = useHomeMachine();
    const state = useKeptHome(machine?.id ?? null);
    const servers = useServers((all) => all.byEndpoint);
    const { status } = useEndpointConnection(machine?.id ?? '');
    const answers = useMachineAnswers(machine?.id ?? '', 'home.watch');

    if (machine === null) {
        return null;
    }

    const note = status !== 'open' ? t('machine.away') : answers ? null : t('machine.old');

    return (
        <div className="flex min-w-0 items-center gap-2 px-3 pt-2 text-xs text-text-muted">
            <Menu.Root>
                <Menu.Trigger
                    className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 hover:bg-surface-hover hover:text-text"
                    aria-label={t('box.menu', { machine: machine.name })}
                >
                    <MachineGlyph icon={servers[machine.id]?.icon ?? null} size={14} className="shrink-0" />
                    <span className="min-w-0 truncate">{machine.name}</span>
                    <Icon icon={ChevronDown} size={12} className="shrink-0" />
                </Menu.Trigger>
                <Menu.Popup className="min-w-60">
                    {machines.length > 1 && (
                        <Menu.Group>
                            <Menu.GroupLabel>{t('machine.keeps')}</Menu.GroupLabel>
                            <Menu.RadioGroup value={machine.id} onValueChange={(id) => useHome.getState().pickMachine(String(id))}>
                                {machines.map((other) => (
                                    <Menu.RadioItem key={other.id} value={other.id}>
                                        <span className="min-w-0 truncate">{other.name}</span>
                                    </Menu.RadioItem>
                                ))}
                            </Menu.RadioGroup>
                            <Menu.Separator />
                        </Menu.Group>
                    )}
                    <Menu.Item disabled={!state?.chat} onClick={() => conversationDialog.set(true)}>
                        <Icon icon={MessagesSquare} size={14} /> {t('conversation.open')}
                    </Menu.Item>
                    {state !== null && status === 'open' && <DeviceItems endpointId={machine.id} state={state} />}
                </Menu.Popup>
            </Menu.Root>
            {note !== null && (
                <span role="status" className="min-w-0 truncate">
                    {note}
                </span>
            )}
            <span className="grow" />
            {state?.chat && <IconButton icon={MessagesSquare} size="sm" label={t('conversation.open')} onClick={() => conversationDialog.set(true)} />}
        </div>
    );
}
