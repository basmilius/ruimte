import { Icon, IconButton, Menu, PromptDialog, useNow } from '@adecore/ui';
import { formatAgo } from '@adecore/ui/format';
import type { GitRepo, LaunchesDocument } from '@ruimte/contracts';
import { GitBranch, Pencil, Play, Plus, Search, ShieldCheck, SquareTerminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useProjectRepos } from '@/controllers/git-repos';
import { titleHere } from '@/i18n/title-here';
import type { Translate } from '@/i18n/translate';
import { afterSettleCandidates, chooseAfterSettle, chooseLaunch, launchActions, showLaunchOutput, startLaunch } from '@/launches/actions';
import { foundText, newSuggestions } from '@/launches/editing';
import { LaunchApprovalDialog } from '@/launches/LaunchApprovalDialog';
import { LaunchDot, LaunchStatusIcon } from '@/launches/LaunchControls';
import { headlineOf, launchSections, shownLaunches, sourceSections, type LaunchView } from '@/launches/model';
import { SourceFailures } from '@/launches/SourceFailures';
import { useLaunches, useLaunchMenuOpen, useLaunchSuggestions, useProjectLaunches } from '@/launches/state';
import { useUi } from '@/state/ui';
import { HeldCommands } from '@/surface/HeldCommand';

/* Launches belong to the project, so the button lives in the rail, and its menu opens beside it. */
export function LaunchChip() {
    const { t } = useTranslation('launches');
    const { key, document, folder, views } = useProjectLaunches();
    const { repos } = useProjectRepos(folder);
    const pressed = useUi((s) => s.panel.open && s.panel.kind === 'launches');
    const ask = useLaunches((s) => s.ask);
    const view = headlineOf(views);
    const menu = useLaunchMenuOpen();

    if (key === null) {
        return null;
    }

    const launches = document === null ? [] : shownLaunches(document);
    const askedName = ask === null ? '' : (launches.find((launch) => launch.id === ask.launchId)?.name ?? '');
    const busyName = ask?.kind === 'busy' ? (launches.find((launch) => launch.id === ask.busy.launchId)?.name ?? '') : '';
    const busyPort = ask?.kind === 'busy' ? ask.busy.port : '';

    return (
        <div className="flex shrink-0">
            <Menu.Root {...menu}>
                <IconButton
                    render={<Menu.Trigger />}
                    label={t('menu.open')}
                    tooltipSide="left"
                    active={pressed}
                    className="aria-expanded:bg-surface-active aria-expanded:text-text"
                >
                    <span className="relative flex">
                        <Icon icon={Play} size={16} />
                        {view !== null && view.phase !== 'idle' && view.phase !== 'held' && (
                            <LaunchDot view={view} className="pointer-events-none absolute -top-0.5 -right-1" />
                        )}
                    </span>
                </IconButton>
                <Menu.Popup side="left" className="min-w-72">
                    <LaunchMenu repos={repos} />
                </Menu.Popup>
            </Menu.Root>

            <LaunchApprovalDialog ask={ask?.kind === 'card' ? ask : null} />

            {/* A machine from before the approval cards asks here, and its yes approves the launch as it runs now. */}
            <PromptDialog
                open={ask?.kind === 'held'}
                title={t('approve.title')}
                description={t('approve.description')}
                confirmLabel={t('approve.confirm')}
                confirmIcon={Play}
                onConfirm={() => {
                    if (ask?.kind === 'held') {
                        useLaunches.getState().setAsk(null);
                        void startLaunch(ask.launchId, { restart: ask.restart, approve: true, replace: ask.replace, owner: ask.owner });
                    }
                }}
                onOpenChange={() => useLaunches.getState().setAsk(null)}
            >
                {ask?.kind === 'held' && <HeldCommands held={ask.held} group={false} />}
            </PromptDialog>

            <PromptDialog
                open={ask?.kind === 'busy'}
                title={t('busy.title', { port: busyPort })}
                description={t('busy.description', { other: busyName, port: busyPort, name: askedName })}
                confirmLabel={t('busy.confirm')}
                confirmIcon={Play}
                onConfirm={() => {
                    if (ask?.kind === 'busy') {
                        useLaunches.getState().setAsk(null);
                        void startLaunch(ask.launchId, { restart: ask.restart, approve: ask.approve, replace: true, owner: ask.owner });
                    }
                }}
                onOpenChange={() => useLaunches.getState().setAsk(null)}
            />
        </div>
    );
}

/*
 * The checkouts come from whoever holds the menu, read before it opens, so the rows do not regroup
 * under a sub-folder while a person looks. The panel shows the output itself, so it leaves that item out.
 */
export function LaunchMenu({ repos, showOutput = true }: { repos: readonly GitRepo[]; showOutput?: boolean }) {
    const { t } = useTranslation('launches');
    const { document, folder, views } = useProjectLaunches();
    const sections = document === null || folder === null ? [] : launchSections(document.launches, folder, repos);
    const listed = document === null ? [] : sourceSections(document);
    const any = sections.length > 0 || listed.length > 0;

    return (
        <>
            {document !== null && document.launches.length === 0 && <FoundInProject document={document} />}
            {sections.map((section, index) => (
                <Menu.Group key={section.label ?? ''}>
                    {index > 0 && section.label === null && <Menu.Separator />}
                    {section.label !== null && <Menu.GroupLabel>{section.label}</Menu.GroupLabel>}
                    {section.launches.map((launch) => {
                        const view = views.get(launch.id);
                        return view === undefined ? null : <LaunchRow key={launch.id} view={view} />;
                    })}
                </Menu.Group>
            ))}
            {listed.map((section) => (
                <Menu.Group key={`${section.source.extension}/${section.source.id}`}>
                    <Menu.GroupLabel>{t('source.from', { name: titleHere(section.source) })}</Menu.GroupLabel>
                    {section.launches.map((launch) => {
                        const view = views.get(launch.id);
                        // An extension lists it, so there is nothing of it to edit here.
                        return view === undefined ? null : <LaunchRow key={launch.id} view={view} listed />;
                    })}
                </Menu.Group>
            ))}
            {document !== null && <SourceFailures document={document} className="flex max-w-72 flex-col gap-1 px-2 py-1.5" />}
            {(any || (document?.sourceFailures ?? []).length > 0) && <Menu.Separator />}
            {document !== null && <AfterSettleMenu document={document} />}
            {any && showOutput && (
                <Menu.Item onClick={() => showLaunchOutput()}>
                    <Icon icon={SquareTerminal} size={14} /> {t('showOutput')}
                </Menu.Item>
            )}
            <Menu.Item onClick={() => useLaunches.getState().setDialog({ kind: 'edit', launchId: null })}>
                <Icon icon={Plus} size={14} /> {t('menu.new')}
            </Menu.Item>
        </>
    );
}

const NO_TASK = '';

/*
 * The task that runs in a worktree chat's worktree once its turn settles. Picking one approves it for
 * the project's worktrees; after its command or environment changed, the approve row picks it again.
 */
function AfterSettleMenu({ document }: { document: LaunchesDocument }) {
    const { t } = useTranslation('launches');
    const candidates = afterSettleCandidates(document);
    const chosen = document.afterSettle;
    const chosenName = candidates.find((launch) => launch.id === chosen?.launchId)?.name ?? null;

    if (candidates.length === 0) {
        return null;
    }
    return (
        <>
            <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger>
                    <span className="flex min-w-0 grow items-center gap-2">
                        <Icon icon={GitBranch} size={14} />
                        <span className="truncate">{t('afterSettle.title')}</span>
                    </span>
                    {chosenName !== null && <Menu.Hint className="max-w-32 truncate">{chosen?.approved === false ? t('phase.held') : chosenName}</Menu.Hint>}
                </Menu.SubmenuTrigger>
                <Menu.Popup className="min-w-56">
                    <Menu.RadioGroup
                        value={chosen?.launchId ?? NO_TASK}
                        onValueChange={(next: string) => void chooseAfterSettle(next === NO_TASK ? null : next)}
                    >
                        <Menu.RadioItem value={NO_TASK}>{t('afterSettle.none')}</Menu.RadioItem>
                        {candidates.map((launch) => (
                            <Menu.RadioItem key={launch.id} value={launch.id}>
                                {launch.name}
                            </Menu.RadioItem>
                        ))}
                    </Menu.RadioGroup>
                    <p className="max-w-72 px-2.5 pt-1 pb-1.5 text-xs text-text-muted">{t('afterSettle.description')}</p>
                </Menu.Popup>
            </Menu.SubmenuRoot>
            {chosen?.approved === false && chosenName !== null && (
                <Menu.Item onClick={() => void chooseAfterSettle(chosen.launchId)}>
                    <Icon icon={ShieldCheck} size={14} /> {t('afterSettle.approve', { name: chosenName })}
                </Menu.Item>
            )}
            <Menu.Separator />
        </>
    );
}

/* A project without launches offers what the machine finds in it, so the first ones need no typing. */
function FoundInProject({ document }: { document: LaunchesDocument }) {
    const { t } = useTranslation('launches');
    const { projectId } = useProjectLaunches();
    const { suggestions } = useLaunchSuggestions(projectId);
    const text = suggestions === null ? null : foundText(newSuggestions(suggestions, document));

    if (suggestions !== null && text === null) {
        return null;
    }
    return (
        <>
            <Menu.Group>
                <Menu.GroupLabel>{t('found.title')}</Menu.GroupLabel>
                <p className="max-w-72 px-2 pb-1.5 text-xs text-text-muted">{text ?? t('found.searching')}</p>
                {text !== null && (
                    <Menu.Item onClick={() => useLaunches.getState().setDialog({ kind: 'import' })}>
                        <Icon icon={Search} size={14} /> {t('found.review')}
                    </Menu.Item>
                )}
            </Menu.Group>
            <Menu.Separator />
        </>
    );
}

/* What a row says beside the name: only a state worth a look, never what the launch runs. */
function rowHint(view: LaunchView, now: number, t: Translate): string | null {
    const { phase, status } = view;
    if (phase === 'held') {
        return t('phase.held');
    }
    if ((phase === 'passed' || phase === 'failed') && status?.endedAt != null) {
        const outcome = phase === 'passed' ? t('phase.passed') : t('exit', { code: status.exitCode ?? '?' });
        return t('ended', { outcome, ago: formatAgo(now - status.endedAt) });
    }
    if (phase === 'starting' || phase === 'stopping') {
        return t(`phase.${phase}`);
    }
    return null;
}

function LaunchRow({ view, listed = false }: { view: LaunchView; listed?: boolean }) {
    const { t } = useTranslation('launches');
    const now = useNow(30_000);
    const { launch } = view;
    const hint = rowHint(view, now, t);

    return (
        <Menu.Row aria-label={launch.name}>
            <Menu.Item onClick={() => chooseLaunch(launch.id)}>
                <LaunchStatusIcon view={view} size={14} />
                <span className="min-w-0 truncate">{launch.name}</span>
                {hint !== null && <Menu.Hint className="max-w-48 truncate">{hint}</Menu.Hint>}
            </Menu.Item>
            {launchActions(view, t).map((action) => (
                <Menu.RowAction
                    key={action.key}
                    icon={action.icon}
                    iconClassName={action.iconClassName}
                    label={action.label}
                    closeOnClick={false}
                    onClick={action.run}
                />
            ))}
            {!listed && (
                <Menu.RowAction
                    icon={Pencil}
                    label={t('editLaunch', { name: launch.name })}
                    onClick={() => useLaunches.getState().setDialog({ kind: 'edit', launchId: launch.id })}
                />
            )}
        </Menu.Row>
    );
}
