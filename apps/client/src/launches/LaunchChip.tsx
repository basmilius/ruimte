import { Icon, IconButton, Menu, PromptDialog, useNow } from '@adecore/ui';
import { formatAgo } from '@adecore/ui/format';
import type { GitRepo, LaunchesDocument } from '@ruimte/contracts';
import { GitBranch, Pencil, Play, Plus, Search, ShieldCheck, SquareTerminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useProjectRepos } from '@/controllers/git-repos';
import type { Translate } from '@/i18n/translate';
import { afterSettleCandidates, chooseAfterSettle, chooseLaunch, launchActions, showLaunchOutput, startLaunch } from '@/launches/actions';
import { launchApprovalAnswers } from '@/launches/approval-answer';
import { foundText, newSuggestions } from '@/launches/editing';
import { LaunchDot, LaunchStatusIcon } from '@/launches/LaunchControls';
import { headlineOf, launchSections, type LaunchView } from '@/launches/model';
import { useLaunches, useLaunchSuggestions, useProjectLaunches, type LaunchesState } from '@/launches/state';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { useUi } from '@/state/ui';
import { HeldCommand } from '@/surface/HeldCommand';
import { fireAndForget } from '@/transport-api/transport';

/* Launches belong to the project, so the button lives in the rail, and its menu opens beside it. */
export function LaunchChip() {
    const { t } = useTranslation('launches');
    const { key, document, folder, views } = useProjectLaunches();
    const { repos } = useProjectRepos(folder);
    const pressed = useUi((s) => s.panel.open && s.panel.kind === 'launches');
    const ask = useLaunches((s) => s.ask);
    const view = headlineOf(views);

    if (key === null) {
        return null;
    }

    const askedName = ask === null ? '' : (document?.launches.find((launch) => launch.id === ask.launchId)?.name ?? '');
    const busyName = ask?.kind === 'busy' ? (document?.launches.find((launch) => launch.id === ask.busy.launchId)?.name ?? '') : '';
    const busyPort = ask?.kind === 'busy' ? ask.busy.port : '';

    return (
        <div className="flex shrink-0">
            <Menu.Root>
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

            <CardDialog ask={ask?.kind === 'card' ? ask : null} />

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
                {ask?.kind === 'held' && (
                    <div className="flex flex-col gap-2">
                        {ask.held.map((held) => (
                            <HeldCommand key={held.launchId} held={held} />
                        ))}
                    </div>
                )}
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
            {sections.length > 0 && <Menu.Separator />}
            {document !== null && <AfterSettleMenu document={document} />}
            {sections.length > 0 && showOutput && (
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

function LaunchRow({ view }: { view: LaunchView }) {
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
            <Menu.RowAction
                icon={Pencil}
                label={t('editLaunch', { name: launch.name })}
                onClick={() => useLaunches.getState().setDialog({ kind: 'edit', launchId: launch.id })}
            />
        </Menu.Row>
    );
}

type CardAsk = Extract<NonNullable<LaunchesState['ask']>, { kind: 'card' }>;

/*
 * The card a start raised, asked here when no canvas of the project stands in the window to show it in its prompt stack.
 * It is the card's own question: the yes goes to the card and approves only what it shows, so a launch that changed
 * since stays unapproved here as on the card. The card goes from here once it is answered anywhere.
 */
function CardDialog({ ask }: { ask: CardAsk | null }) {
    const { t } = useTranslation(['launches', 'prompts']);
    const approval = useLaunchApprovals((s) =>
        ask === null ? undefined : (s.approvals[ask.owner.endpointId] ?? []).find((candidate) => candidate.requestId === ask.requestId)
    );
    const close = (): void => useLaunches.getState().setAsk(null);
    const name = approval?.name ?? '';
    // Only a list that came in and lacks the card says it is gone; before the list, the start's own words stand.
    const listed = useLaunchApprovals((s) => ask !== null && s.approvals[ask.owner.endpointId] !== undefined);
    const gone = ask !== null && approval === undefined && listed;

    return (
        <PromptDialog
            open={ask !== null}
            title={approval === undefined ? t('prompts:launchApproval.headingUnnamed') : t('prompts:launchApproval.heading', { name })}
            description={t('prompts:launchApproval.body')}
            confirmLabel={t('prompts:launchApproval.confirm')}
            confirmIcon={Play}
            confirmDisabled={approval?.changed === true || gone}
            secondary={{
                label: t('prompts:launchApproval.decline'),
                onClick: () => {
                    if (ask !== null) {
                        void fireAndForget('launch.decline', launchApprovalAnswers.decline(ask.owner.endpointId, ask.requestId));
                    }
                    close();
                }
            }}
            onConfirm={async () => {
                if (ask === null || approval === undefined) {
                    return;
                }
                if (!(await launchApprovalAnswers.approve(ask.owner.endpointId, approval))) {
                    throw new Error(t('prompts:error.expired'));
                }
                // The start after the yes may ask again (a port that is taken), which replaces this question.
                if (useLaunches.getState().ask === ask) {
                    close();
                }
            }}
            onOpenChange={close}
        >
            {ask !== null && (
                <div className="flex flex-col gap-2">
                    {(approval?.held ?? ask.held).map((held) => (
                        <HeldCommand key={held.launchId} held={held} />
                    ))}
                    {approval?.changed === true && <p className="text-xs text-status-needs-you">{t('prompts:launchApproval.changed', { name })}</p>}
                    {gone && <p className="text-xs text-status-needs-you">{t('prompts:launchApproval.gone')}</p>}
                </div>
            )}
        </PromptDialog>
    );
}
