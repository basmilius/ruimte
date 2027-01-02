import { Button, Icon, Tooltip } from '@adecore/ui';
import { LocateFixed } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAgentChats } from '@/chat-offer/chat-chooser';
import { PullRequestButton } from '@/git/PullRequest';
import type { BranchChanges } from '@/git/use-branch-changes';
import type { WorktreeEntry } from '@/git/worktree-entries';
import { MergeButton, WorktreeMark, WorktreeStatus, type WorktreeActions } from '@/git/WorktreeList';
import { WorktreePortLine } from '@/git/WorktreePortLine';
import { focusChat } from '@/plan/plan-actions';
import { LineCounts, WorktreeTestsLine } from '@/surface/WorktreeTests';
import { sizeSentence } from '@/worktree-rules/worktree-rows';
import { memberWorktree } from '@/worktree-rules/worktree-sets';

interface WorktreeHeadProps {
    entry: WorktreeEntry;
    /* The repository the worktree was made from, while the project holds several. */
    repo: string | null;
    /* What put the panel here: the selected node, or the folder of the worktree. */
    tooltip: string;
    /* True while the selection put the panel here, which the head marks. */
    following: boolean;
    disabled: boolean;
    pullRequests: BranchChanges;
    actions: WorktreeActions;
}

/* The top of the panel inside a worktree: whose work it is, how much there is, how the tests went and what can be done with it. */
export function WorktreeHead({ entry, repo, tooltip, following, disabled, pullRequests, actions }: WorktreeHeadProps) {
    const { t } = useTranslation(['panels', 'canvas']);
    const { worktree, set, agent, title } = entry;
    const opener = useAgentChats().find((candidate) => candidate.id === agent?.id)?.opener ?? null;
    const members = set === null ? [{ label: null, one: worktree }] : set.members.map((member) => ({ label: member.label, one: memberWorktree(set, member) }));
    const parts = members.map((part) => ({ ...part, change: pullRequests.of({ cwd: part.one.path, branch: part.one.branch }) }));

    return (
        <section aria-label={t('git.worktree.label')} className="flex shrink-0 flex-col gap-1.5 border-b border-border px-3 py-2 text-xs text-text-muted">
            <div className="flex min-w-0 items-center gap-2">
                <WorktreeMark entry={entry} />
                <Tooltip label={tooltip}>
                    <span className="flex min-w-0 grow items-center gap-2 text-sm text-text">
                        {repo !== null && <span className="shrink-0 text-text-muted">{repo}</span>}
                        <span className={agent === null ? 'truncate font-mono' : 'truncate'}>{title}</span>
                        {following && <Icon icon={LocateFixed} size={12} className="shrink-0 text-text-faint" />}
                    </span>
                </Tooltip>
                <WorktreeStatus entry={entry} />
            </div>
            {agent !== null && (
                <div className="flex min-w-0 items-center gap-2">
                    {opener !== null && <span className="min-w-0 truncate">{t('canvas:agentChat.openedBy', { chat: opener.title })}</span>}
                    <Button size="xs" className="-ml-2 shrink-0" onClick={() => focusChat(agent.id)}>
                        {t('worktree.list.showAgent')}
                    </Button>
                </div>
            )}
            {parts.map(({ label, one, change }) => (
                <div key={one.path} className="flex min-w-0 flex-col gap-1">
                    {(label !== null || one.size !== undefined) && (
                        <div className="flex min-w-0 items-center gap-2">
                            {label !== null && <span className="shrink-0 text-text">{label}</span>}
                            {one.size !== undefined && <span className="min-w-0 grow truncate">{sizeSentence(one)}</span>}
                            {one.size !== undefined && <LineCounts size={one.size} />}
                        </div>
                    )}
                    {one.tests !== undefined && <WorktreeTestsLine tests={one.tests} detailed />}
                    {change !== null && <PullRequestButton change={change} cwd={one.path} detailed />}
                    {one.port !== undefined && one.missing !== true && <WorktreePortLine path={one.path} port={one.port} />}
                </div>
            ))}
            <div className="flex flex-wrap items-center gap-1">
                {set === null && (
                    <Button size="xs" variant="secondary" disabled={disabled} onClick={() => actions.onView(entry)}>
                        {t('worktree.menu.view')}
                    </Button>
                )}
                <MergeButton entry={entry} disabled={disabled} onMerge={actions.onMerge} />
                <Button size="xs" disabled={disabled} onClick={() => actions.onRemove(entry)}>
                    {t('worktree.list.remove')}
                </Button>
            </div>
        </section>
    );
}
