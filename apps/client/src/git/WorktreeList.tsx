import { hasProviderLogo, ProviderLogo } from '@adecore/agents-react/providers';
import { Button, Icon, IconButton, Menu, PanelEmpty, Pill, RelativeTime, SectionLabel, Tooltip } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import type { Worktree } from '@ruimte/contracts';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, CircleCheck, CircleX, FolderX, GitFork, Lock, MoreHorizontal, ScanSearch, Trash } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { WaitLabel } from '@/attention/WaitLabel';
import { WorkingMark } from '@/attention/WorkingMark';
import { PullRequestButton } from '@/git/PullRequest';
import type { BranchChanges } from '@/git/use-branch-changes';
import { WORKTREE_GROUPS, type WorktreeEntry } from '@/git/worktree-entries';
import { focusChat } from '@/plan/plan-actions';
import { conflictsDialog } from '@/registry/conflicts-dialog';
import { useGit } from '@/state/git';
import { LineCounts, WorktreeTestsLine } from '@/surface/WorktreeTests';
import { workBadgesLabel } from '@/worktree-rules/worktree-rows';
import { memberWorktree } from '@/worktree-rules/worktree-sets';
import { newWorktreeChatDialog } from '@/worktrees/dialogs';
import { ShowNodeItem, WorkCounts } from '@/worktrees/WorktreeMenu';

// From this many worktrees on, one whose agent is at work takes a single line.
const BUSY_FROM = 8;

/* What a worktree can be asked, by its row and by the head of the panel inside it. */
export interface WorktreeActions {
    /* Points the panel at the worktree. */
    onEnter(entry: WorktreeEntry): void;
    /* Enters the worktree and opens everything it holds in a tab. */
    onView(entry: WorktreeEntry): void;
    onMerge(entry: WorktreeEntry): void;
    onRemove(entry: WorktreeEntry): void;
    onReveal(nodeId: string): void;
    onInspect(worktree: Worktree, agentWorking: boolean): void;
}

interface WorktreeListProps {
    entries: readonly WorktreeEntry[];
    /* The repository the worktrees were made from, named on each row while the project holds several. */
    repo: string | null;
    /* While something runs or the machine is out of reach: the list stays to be read, and nothing on it can be asked. */
    disabled: boolean;
    pullRequests: BranchChanges;
    actions: WorktreeActions;
    /* Absent where there is nothing to merge in one go. */
    onMergeAll?: () => void;
}

/* Every worktree of the project, what waits on a person first. */
export function WorktreeList({ entries, repo, disabled, pullRequests, actions, onMergeAll }: WorktreeListProps) {
    const { t } = useTranslation('panels');
    const folded = useGit((state) => state.foldedWorktreeGroups);

    const newChat = (
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => newWorktreeChatDialog.set(true)}>
            {t('worktree.list.newChat')}
        </Button>
    );

    if (entries.length === 0) {
        return (
            <PanelEmpty icon={GitFork} title={t('worktree.list.empty.title')} action={newChat}>
                {t('worktree.list.empty.text')}
            </PanelEmpty>
        );
    }

    return (
        <>
            <div className="min-h-0 grow overflow-y-auto pb-2">
                {WORKTREE_GROUPS.map((group) => {
                    const rows = entries.filter((entry) => entry.group === group);
                    const open = !folded.includes(group);

                    if (rows.length === 0) {
                        return null;
                    }

                    return (
                        <section key={group} aria-label={t(`worktree.list.group.${group}`)}>
                            <button
                                type="button"
                                aria-expanded={open}
                                className="focus-ring flex h-8 w-full items-center gap-1.5 px-3 text-left"
                                onClick={() => useGit.getState().toggleWorktreeGroup(group)}
                            >
                                <Icon icon={open ? ChevronDown : ChevronRight} size={12} className="shrink-0 text-text-faint" />
                                <SectionLabel>{t(`worktree.list.group.${group}`)}</SectionLabel>
                                <span className="text-xs text-text-faint tabular-nums">{formatNumber(rows.length)}</span>
                            </button>
                            {open &&
                                rows.map((entry) => (
                                    <WorktreeRow
                                        key={entry.worktree.path}
                                        entry={entry}
                                        repo={repo}
                                        compact={group === 'working' && entries.length >= BUSY_FROM}
                                        disabled={disabled}
                                        pullRequests={pullRequests}
                                        actions={actions}
                                    />
                                ))}
                        </section>
                    );
                })}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2 border-t border-border p-2">
                {newChat}
                {onMergeAll !== undefined && (
                    <Button size="sm" disabled={disabled} onClick={onMergeAll}>
                        {t('worktree.list.mergeAll')}
                    </Button>
                )}
            </div>
        </>
    );
}

interface WorktreeRowProps {
    entry: WorktreeEntry;
    repo: string | null;
    /* One line: the title, the size and the status. */
    compact: boolean;
    disabled: boolean;
    pullRequests: BranchChanges;
    actions: WorktreeActions;
}

function WorktreeRow({ entry, repo, compact, disabled, pullRequests, actions }: WorktreeRowProps) {
    const { t } = useTranslation('panels');
    const { worktree, set, title, agent } = entry;
    const missing = worktree.missing === true;
    const members = set?.members ?? [];

    return (
        <div className="group/worktree relative flex gap-2 px-3 py-1.5 focus-within:bg-surface-hover hover:bg-surface-hover">
            <WorktreeMark entry={entry} />
            <div className="flex min-w-0 grow flex-col gap-0.5">
                <div className="flex min-h-5 min-w-0 items-center gap-2">
                    <button
                        type="button"
                        disabled={disabled || missing}
                        className={clsx(
                            'min-w-0 grow truncate text-left text-sm text-text before:absolute before:inset-0 focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-accent-on-surface',
                            agent === null && 'font-mono'
                        )}
                        onClick={() => actions.onEnter(entry)}
                    >
                        {title}
                    </button>
                    {worktree.locked === true && <Icon icon={Lock} size={12} className="shrink-0 text-text-muted" />}
                    {compact && set === null && <WorktreePullRequest worktree={worktree} pullRequests={pullRequests} />}
                    {compact && <WorktreeSizeMark worktree={worktree} />}
                    <WorktreeStatus entry={entry} />
                </div>
                {!compact && (
                    <>
                        <div className="flex min-w-0 items-center gap-2 text-xs text-text-muted">
                            {repo !== null && set === null && <span className="shrink-0">{repo}</span>}
                            <span className={clsx('min-w-0 grow truncate', agent !== null && 'font-mono')}>
                                {agent === null ? t('worktree.list.noAgentHere') : worktree.branch}
                            </span>
                            {set === null && <WorktreePullRequest worktree={worktree} pullRequests={pullRequests} />}
                            {set === null ? <WorktreeSizeMark worktree={worktree} /> : <span>{t('git.branchMenu.chipRepos', { count: members.length })}</span>}
                        </div>
                        {set !== null &&
                            members.map((member) => {
                                const one = memberWorktree(set, member);

                                return (
                                    <div key={member.path} className="flex min-w-0 items-start gap-2 text-xs text-text-muted">
                                        <span className="max-w-24 shrink-0 truncate">{member.label}</span>
                                        <span className="min-w-0 grow">
                                            {one.missing === true ? t('worktree.menu.folderMissing') : one.tests && <WorktreeTestsLine tests={one.tests} />}
                                        </span>
                                        <WorktreePullRequest worktree={one} pullRequests={pullRequests} />
                                        <WorktreeSizeMark worktree={one} />
                                    </div>
                                );
                            })}
                        {set?.skipped.map((label) => (
                            <div key={label} className="flex min-w-0 gap-2 text-xs text-text-faint">
                                <span className="max-w-24 shrink-0 truncate">{label}</span>
                                <span>{t('worktree.set.notInIt')}</span>
                            </div>
                        ))}
                        <div className="flex min-h-6 min-w-0 items-center gap-3">
                            <WaitsOn entry={entry} />
                            {set === null && !missing && worktree.tests !== undefined && <WorktreeTestsLine tests={worktree.tests} />}
                        </div>
                    </>
                )}
            </div>
            <RowActions entry={entry} disabled={disabled} actions={actions} />
        </div>
    );
}

/* Stands on the line of the branch and not on the last one, which the actions of the row cover. */
function WorktreePullRequest({ worktree, pullRequests }: { worktree: Worktree; pullRequests: BranchChanges }) {
    const change = pullRequests.of({ cwd: worktree.path, branch: worktree.branch });

    return change === null ? null : <PullRequestButton change={change} cwd={worktree.path} />;
}

/* The CLI of the agent, or that no agent works here. */
export function WorktreeMark({ entry }: { entry: WorktreeEntry }) {
    const { provider, worktree } = entry;

    return (
        <span className="flex size-5 shrink-0 items-center justify-center text-text-muted">
            {provider !== null && hasProviderLogo(provider) ? (
                <ProviderLogo provider={provider} size={14} />
            ) : (
                <Icon icon={worktree.missing === true ? FolderX : GitFork} size={14} />
            )}
        </span>
    );
}

/* How the work stands, at the end of the first line: an icon with the words behind it, and since when where that is known. */
export function WorktreeStatus({ entry }: { entry: WorktreeEntry }) {
    const { t } = useTranslation('panels');
    const { worktree, group, wait, since, working, agent } = entry;

    if (worktree.missing === true) {
        return <span className="shrink-0 text-xs text-text-muted">{t('worktree.menu.folderMissing')}</span>;
    }

    return (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-text-muted">
            {wait !== null && <WaitLabel detail={wait} />}
            {group === 'failed' && (
                <Pill size="sm" tone="error" icon={<Icon icon={CircleX} size={12} />}>
                    <span className="sr-only">{t('worktree.list.group.failed')}</span>
                    <RelativeTime at={since} tooltip={false} />
                </Pill>
            )}
            {group === 'finished' && (
                <Tooltip label={t('worktree.list.group.finished')}>
                    <span className="flex items-center gap-1.5">
                        <Icon icon={CircleCheck} size={12} className="text-status-idle" />
                        <span className="sr-only">{t('worktree.list.group.finished')}</span>
                        {since !== null && <RelativeTime at={since} tooltip={false} />}
                    </span>
                </Tooltip>
            )}
            {working && wait === null && <WorkingMark {...(agent === null ? {} : { chatId: agent.id })} />}
        </span>
    );
}

/* What the row waits on a person for, which opens the chat that asks or the merge that stopped. */
function WaitsOn({ entry }: { entry: WorktreeEntry }) {
    const { t } = useTranslation('panels');
    const { worktree, wait, agent } = entry;

    if (wait !== null && agent !== null) {
        return (
            <button
                type="button"
                className="focus-ring relative min-w-0 shrink-0 rounded-sm text-xs text-text hover:underline"
                onClick={() => focusChat(agent.id)}
            >
                {t(`worktree.list.asks.${wait.kind}`)}
            </button>
        );
    }

    const operation = worktree.work?.operation;

    return operation === undefined ? null : <span className="min-w-0 truncate text-xs text-status-needs-you">{t(`git.conflict.${operation}`)}</span>;
}

/* The lines the work adds and deletes; a machine that does not count them says how many files and commits there are. */
function WorktreeSizeMark({ worktree }: { worktree: Worktree }) {
    const { work, size } = worktree;

    if (size === undefined) {
        return <WorkCounts worktree={worktree} />;
    }

    const words = work === undefined ? '' : workBadgesLabel(worktree, work);

    return (
        <Tooltip label={words} disabled={words === ''}>
            <span className="relative flex shrink-0">
                <LineCounts size={size} />
            </span>
        </Tooltip>
    );
}

/*
 * Laid over the last line on the ground of the row, so the row keeps its height when they appear. Transparent instead of
 * `hidden` while the row is at rest, so the keyboard still reaches them. They stay while their menu is open.
 */
const ACTIONS =
    'pointer-events-none absolute right-2 bottom-1 flex items-center gap-1 bg-surface-hover pl-2 opacity-0 group-hover/worktree:pointer-events-auto group-hover/worktree:opacity-100 group-focus-within/worktree:pointer-events-auto group-focus-within/worktree:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100';

function RowActions({ entry, disabled, actions }: { entry: WorktreeEntry; disabled: boolean; actions: WorktreeActions }) {
    const { t } = useTranslation('panels');
    const { worktree, set, agent, working } = entry;

    if (worktree.missing === true) {
        return (
            <span className={ACTIONS}>
                <Button size="xs" variant="secondary" disabled={disabled} onClick={() => actions.onRemove(entry)}>
                    {t('worktree.list.remove')}
                </Button>
            </span>
        );
    }

    return (
        <span className={ACTIONS}>
            <Button size="xs" variant="secondary" disabled={disabled} onClick={() => actions.onView(entry)}>
                {t('worktree.list.view')}
            </Button>
            <MergeButton entry={entry} disabled={disabled} onMerge={actions.onMerge} />
            <Menu.Root>
                <IconButton icon={MoreHorizontal} size="sm" label={t('worktree.menu.actions')} render={<Menu.Trigger />} disabled={disabled} />
                <Menu.Popup align="end">
                    {agent !== null && <ShowNodeItem node={agent} onReveal={actions.onReveal} />}
                    {set === null && (
                        <Menu.Item onClick={() => actions.onInspect(worktree, working)}>
                            <Icon icon={ScanSearch} size={14} /> {t('worktree.menu.inspect')}
                        </Menu.Item>
                    )}
                    {(agent !== null || set === null) && <Menu.Separator />}
                    <Menu.Item className="text-status-error" onClick={() => actions.onRemove(entry)}>
                        <Icon icon={Trash} size={14} /> {t('worktree.menu.remove')}
                    </Menu.Item>
                </Menu.Popup>
            </Menu.Root>
        </span>
    );
}

/* Merge, or Resolve where a merge or a rebase stopped halfway. */
export function MergeButton({ entry, disabled, onMerge }: { entry: WorktreeEntry; disabled: boolean; onMerge(entry: WorktreeEntry): void }) {
    const { t } = useTranslation('panels');
    const { worktree, set } = entry;
    const stopped = (set?.members ?? [worktree]).find((one) => one.work?.operation !== undefined);

    if (stopped !== undefined) {
        return (
            <Button size="xs" variant="secondary" disabled={disabled} onClick={() => conflictsDialog.set({ cwd: stopped.path })}>
                {t('git.conflict.resolve')}
            </Button>
        );
    }

    return (
        <Button size="xs" variant="secondary" disabled={disabled} onClick={() => onMerge(entry)}>
            {t('worktree.list.merge')}
        </Button>
    );
}
