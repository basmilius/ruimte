import { Button, Icon, SectionLabel, Tile } from '@adecore/ui';
import type { HomeState } from '@ruimte/contracts';
import { Container, FolderOpen, MessageCircle, MessageSquarePlus, MonitorSmartphone, RotateCw } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MachineGlyph } from '@/machines/MachineGlyph';
import { newChat } from '@/project/new-chat';
import { useHome } from '@/state/home';
import { useProjectList } from '@/state/project-list';
import { useServers } from '@/state/server';
import { useUi } from '@/state/ui';
import { useKeyOf } from '@/surface/shortcut-overrides';
import { useAgentStanding } from './agent-standing';
import { suggest, useQuestion } from './asking';
import type { HomeMachine } from './home-machine';
import { useOtherDevices } from './other-devices';
import { retryHomePage, type HomePage } from './pages';
import { takeOver } from './take-over';
import { addMachineDialog, openInContainer, useWays } from './ways';

const EXAMPLES = ['morning', 'open', 'week'] as const;
/* What a person without a project can ask, whose agents and projects have nothing to tell yet. */
const FIRST_EXAMPLES = ['firstHome', 'firstProject', 'firstAgent'] as const;

function Group({ label, children }: { label: string; children: ReactNode }) {
    const title = useId();

    return (
        <section aria-labelledby={title} className="flex min-w-0 shrink-0 flex-col gap-2">
            <SectionLabel id={title} render={<h2 />}>
                {label}
            </SectionLabel>
            {children}
        </section>
    );
}

/* The ways to start, large, for a page nobody wrote yet. */
export function StartTiles() {
    const { t } = useTranslation('shell');
    const { before, offersChat, offersContainer } = useWays();
    const waits = before !== null;
    const newChatKey = useKeyOf('chat-new');

    return (
        <Group label={t('start.start')}>
            <Tile
                icon={<Icon icon={FolderOpen} size={16} />}
                title={t('projectMenu.openFolder')}
                description={t('start.openFolderFirst')}
                primary={!waits}
                disabled={waits}
                onClick={() => useUi.getState().openFolderBrowser()}
            />
            {offersChat && (
                <Tile
                    icon={<Icon icon={MessageSquarePlus} size={16} />}
                    title={t('chats.newChat')}
                    description={t('chats.newChatHint')}
                    shortcut={newChatKey}
                    disabled={waits}
                    onClick={newChat}
                />
            )}
            <Tile
                icon={<Icon icon={MonitorSmartphone} size={16} />}
                title={t('start.connectMachine')}
                description={t('start.throughAccount')}
                disabled={waits}
                onClick={() => addMachineDialog.set('add')}
            />
            {offersContainer && (
                <Tile
                    icon={<Icon icon={Container} size={16} />}
                    title={t('start.devcontainer')}
                    description={t('start.devcontainerHint')}
                    disabled={waits}
                    onClick={openInContainer}
                />
            )}
        </Group>
    );
}

function Elsewhere({ endpointId, state }: { endpointId: string; state: HomeState }) {
    const { t } = useTranslation('home');
    const devices = useOtherDevices(state).filter((device) => device.updatedAt !== null);

    if (devices.length === 0) {
        return null;
    }

    return (
        <Group label={t('take.useHomeOf')}>
            <div className="flex flex-wrap gap-2">
                {devices.map((device) => (
                    <Button key={device.id} variant="secondary" onClick={() => takeOver(endpointId, state, device)}>
                        {device.name}
                    </Button>
                ))}
            </div>
        </Group>
    );
}

function Examples({ endpointId }: { endpointId: string }) {
    const { t } = useTranslation('home');
    const { sending } = useQuestion(endpointId);
    const missing = useAgentStanding(endpointId) === 'missing';
    const hasProjects = useProjectList((state) => state.projects.some((project) => project.endpointId === endpointId && project.summary.scratch !== true));

    if (missing) {
        return null;
    }

    return (
        <Group label={t(hasProjects ? 'examples.label' : 'examples.firstLabel')}>
            {(hasProjects ? EXAMPLES : FIRST_EXAMPLES).map((example) => (
                <Tile
                    key={example}
                    size="sm"
                    icon={<Icon icon={MessageCircle} size={14} />}
                    title={t(`examples.${example}`)}
                    disabled={sending}
                    onClick={() => suggest(endpointId, t(`examples.${example}`))}
                />
            ))}
        </Group>
    );
}

/* Several machines and none of them this one, so a person says which keeps their Home. */
function MachineChoice({ machines }: { machines: readonly HomeMachine[] }) {
    const { t } = useTranslation('home');
    const servers = useServers((state) => state.byEndpoint);

    return (
        <Group label={t('machine.choose')}>
            {machines.map((machine) => (
                <Tile
                    key={machine.id}
                    size="sm"
                    icon={<MachineGlyph icon={servers[machine.id]?.icon ?? null} size={14} />}
                    title={machine.name}
                    onClick={() => useHome.getState().pickMachine(machine.id)}
                />
            ))}
        </Group>
    );
}

/* Why the page could not be read, over the one there was or in place of one. */
export function PageFailure({ endpointId, reason }: { endpointId: string; reason: string }) {
    const { t } = useTranslation(['home', 'common']);

    return (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm text-text-muted">
            <p>{t('page.failed', { reason })}</p>
            <Button size="sm" variant="secondary" onClick={() => retryHomePage(endpointId)}>
                <Icon icon={RotateCw} size={12} /> {t('common:action.retry')}
            </Button>
        </div>
    );
}

/* The second column of a page without cards: what to ask, or why nothing can be asked yet. */
export function EmptySecond({ page, machine, machines }: { page: HomePage; machine: HomeMachine | null; machines: readonly HomeMachine[] }) {
    const { t } = useTranslation('home');

    if (machine === null) {
        return machines.length === 0 ? null : <MachineChoice machines={machines} />;
    }

    if (page.standing === 'ready' && page.state !== null) {
        return (
            <>
                <Elsewhere endpointId={machine.id} state={page.state} />
                <Examples endpointId={machine.id} />
            </>
        );
    }

    if (page.standing === 'outdated') {
        return <p className="text-sm text-text-muted">{t('machine.outdated', { machine: machine.name })}</p>;
    }

    return page.failure === null ? null : <PageFailure endpointId={machine.id} reason={page.failure} />;
}
