import { Icon, IconButton, Menu, PromptDialog, useNow } from '@adecore/ui';
import { formatAgo } from '@adecore/ui/format';
import type { GitRepo, LaunchBusy, LaunchesDocument } from '@ruimte/contracts';
import { GitBranch, Pencil, Play, Plus, Search, ShieldCheck, SquareTerminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useProjectRepos } from '@/controllers/git-repos';
import { titleHere } from '@/i18n/title-here';
import type { Translate } from '@/i18n/translate';
import {
    approveForWorktrees,
    chooseAfterSettle,
    chooseBeforeStart,
    chooseLaunch,
    launchActions,
    showLaunchOutput,
    startLaunch,
    worktreeTaskCandidates
} from '@/launches/actions';
import { foundText, newSuggestions } from '@/launches/editing';
import { LaunchApprovalDialog } from '@/launches/LaunchApprovalDialog';
import { LaunchDot, LaunchStatusIcon } from '@/launches/LaunchControls';
import { headlineOf, launchSections, shownLaunches, sourceSections, type LaunchView } from '@/launches/model';
import { SourceFailures } from '@/launches/SourceFailures';
import { useLaunches, useLaunchMenuOpen, useLaunchSuggestions, useProjectLaunches, type LaunchOwner } from '@/launches/state';
import { basenameOf } from '@/paths/file-path';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useProjectList } from '@/state/project-list';
import { useUi } from '@/state/ui';
import { HeldCommands } from '@/surface/HeldCommand';
import { useMachineAnswers } from '@/transport/features';

/* Launches belong to the project, so the button lives in the rail, and its menu opens beside it. */
export function LaunchChip() {
    const { t } = useTranslation('launches');
    const { key, document, folder, views, worktreeViews } = useProjectLaunches();
    const { repos } = useProjectRepos(folder);
    const pressed = useUi((s) => s.panel.open && s.panel.kind === 'launches');
    const ask = useLaunches((s) => s.ask);
    const view = headlineOf(new Map([...views, ...worktreeViews]));
    const menu = useLaunchMenuOpen();

    if (key === null) {
        return null;
    }

    const launches = document === null ? [] : shownLaunches(document);
    const askedName = ask === null ? '' : (launches.find((launch) => launch.id === ask.launchId)?.name ?? '');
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
                description={ask?.kind === 'busy' && <BusyQuestion owner={ask.owner} busy={ask.busy} name={askedName} />}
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

/* Any project of the machine may hold the port, and a launch id such as `dev` repeats between them, so the holder is named from its own project. */
function BusyQuestion({ owner, busy, name }: { owner: LaunchOwner; busy: LaunchBusy; name: string }) {
    const { t } = useTranslation('launches');
    const holder = useLaunches((s) => s.documents[endpointKey(owner.endpointId, busy.projectId)]);
    const project = useProjectList((s) => s.projects.find((row) => row.endpointId === owner.endpointId && row.summary.projectId === busy.projectId));
    // Launches are read only for a project this window had on screen, and an id is a readable word.
    const other = holder?.launches.find((launch) => launch.id === busy.launchId)?.name ?? busy.launchId;

    if (busy.projectId === owner.projectId) {
        return t('busy.description', { other, name });
    }

    return t('busy.otherProject', { other, project: project?.summary.name ?? busy.projectId, name });
}

/*
 * The checkouts come from whoever holds the menu, read before it opens, so the rows do not regroup
 * under a sub-folder while a person looks. The panel shows the output itself, so it leaves that item out.
 */
export function LaunchMenu({ repos, showOutput = true }: { repos: readonly GitRepo[]; showOutput?: boolean }) {
    const { t } = useTranslation('launches');
    const { document, folder, views, worktreeViews } = useProjectLaunches();
    // One a person stopped, or whose worktree is gone, is no news any more.
    const runs = [...worktreeViews].filter(([, view]) => view.phase !== 'idle');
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
            {runs.length > 0 && (
                <Menu.Group>
                    <Menu.GroupLabel>{t('worktrees.running')}</Menu.GroupLabel>
                    {runs.map(([key, view]) => (
                        <LaunchRow key={key} view={view} />
                    ))}
                </Menu.Group>
            )}
            {(any || (document?.sourceFailures ?? []).length > 0) && <Menu.Separator />}
            {document !== null && <WorktreeApprovals document={document} />}
            {document !== null && <WorktreeTasks document={document} />}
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

/* Which launches an agent may start in its own worktree. A yes covers the command as it stands, so the row shows it. */
function WorktreeApprovals({ document }: { document: LaunchesDocument }) {
    const { t } = useTranslation('launches');
    const answers = useMachineAnswers(useEndpointId(), 'launch.approveWorktrees');

    if (!answers || document.launches.length === 0) {
        return null;
    }

    const approved = new Set(document.worktrees);

    return (
        <Menu.SubmenuRoot>
            <Menu.SubmenuTrigger>
                <span className="flex min-w-0 grow items-center gap-2">
                    <Icon icon={ShieldCheck} size={14} />
                    <span className="truncate">{t('worktrees.approve')}</span>
                </span>
            </Menu.SubmenuTrigger>
            <Menu.Popup className="min-w-56">
                {document.launches.map((launch) => (
                    <Menu.Item key={launch.id} disabled={approved.has(launch.id)} onClick={() => void approveForWorktrees(launch.id)}>
                        <span className="min-w-0 truncate">{launch.name}</span>
                        <Menu.Hint className="max-w-48 truncate">
                            {approved.has(launch.id) ? t('worktrees.approved') : (launch.command ?? membersText(document, launch.launches ?? []))}
                        </Menu.Hint>
                    </Menu.Item>
                ))}
                <p className="max-w-72 px-2.5 pt-1 pb-1.5 text-xs text-text-muted">{t('worktrees.description')}</p>
            </Menu.Popup>
        </Menu.SubmenuRoot>
    );
}

function membersText(document: LaunchesDocument, members: readonly string[]): string {
    return document.launches
        .filter((launch) => members.includes(launch.id))
        .map((launch) => launch.name)
        .join(', ');
}

const NO_TASK = '';

const CHOOSE = { beforeStart: chooseBeforeStart, afterSettle: chooseAfterSettle };

/* The tasks that run in the worktrees of chats on their own: one before a chat starts in a new worktree, one after it settles. */
function WorktreeTasks({ document }: { document: LaunchesDocument }) {
    const preparesWorktrees = useMachineAnswers(useEndpointId(), 'launch.beforeStart');

    if (worktreeTaskCandidates(document).length === 0) {
        return null;
    }

    return (
        <>
            {preparesWorktrees && <WorktreeTaskMenu document={document} moment="beforeStart" />}
            <WorktreeTaskMenu document={document} moment="afterSettle" />
            <Menu.Separator />
        </>
    );
}

/* Picking a task approves it for the project's worktrees; after its command or environment changed, the approve row picks it again. */
function WorktreeTaskMenu({ document, moment }: { document: LaunchesDocument; moment: keyof typeof CHOOSE }) {
    const { t } = useTranslation('launches');
    const candidates = worktreeTaskCandidates(document);
    const choose = CHOOSE[moment];
    const chosen = document[moment];
    const chosenName = candidates.find((launch) => launch.id === chosen?.launchId)?.name ?? null;

    return (
        <>
            <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger>
                    <span className="flex min-w-0 grow items-center gap-2">
                        <Icon icon={GitBranch} size={14} />
                        <span className="truncate">{t(`${moment}.title`)}</span>
                    </span>
                    {chosenName !== null && <Menu.Hint className="max-w-32 truncate">{chosen?.approved === false ? t('phase.held') : chosenName}</Menu.Hint>}
                </Menu.SubmenuTrigger>
                <Menu.Popup className="min-w-56">
                    <Menu.RadioGroup value={chosen?.launchId ?? NO_TASK} onValueChange={(next: string) => void choose(next === NO_TASK ? null : next)}>
                        <Menu.RadioItem value={NO_TASK}>{t(`${moment}.none`)}</Menu.RadioItem>
                        {candidates.map((launch) => (
                            <Menu.RadioItem key={launch.id} value={launch.id}>
                                {launch.name}
                            </Menu.RadioItem>
                        ))}
                    </Menu.RadioGroup>
                    <p className="max-w-72 px-2.5 pt-1 pb-1.5 text-xs text-text-muted">{t(`${moment}.description`)}</p>
                </Menu.Popup>
            </Menu.SubmenuRoot>
            {chosen?.approved === false && chosenName !== null && (
                <Menu.Item onClick={() => void choose(chosen.launchId)}>
                    <Icon icon={ShieldCheck} size={14} /> {t(`${moment}.approve`, { name: chosenName })}
                </Menu.Item>
            )}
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
    const { launch, worktree } = view;
    const place = worktree === undefined ? null : basenameOf(worktree);
    const hint = [place, rowHint(view, now, t)].filter((part) => part !== null).join(' · ');

    return (
        <Menu.Row aria-label={place === null ? launch.name : t('worktrees.run', { name: launch.name, worktree: place })}>
            <Menu.Item onClick={() => chooseLaunch(launch.id, worktree)}>
                <LaunchStatusIcon view={view} />
                <span className="min-w-0 truncate">{launch.name}</span>
                {hint !== '' && <Menu.Hint className="max-w-48 truncate">{hint}</Menu.Hint>}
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
            {!listed && worktree === undefined && (
                <Menu.RowAction
                    icon={Pencil}
                    label={t('editLaunch', { name: launch.name })}
                    onClick={() => useLaunches.getState().setDialog({ kind: 'edit', launchId: launch.id })}
                />
            )}
        </Menu.Row>
    );
}
