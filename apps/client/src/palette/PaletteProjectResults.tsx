import { CliMark } from '@adecore/agents-react/providers';
import { CommandPalette, Icon, RelativeTime } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import type { AgentKind, ProjectSearchHit } from '@ruimte/contracts';
import type { TFunction } from 'i18next';
import { Bot, GitCommitHorizontal, ListChecks, MessageSquare } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { kindIcon } from '@/output/kinds';
import type { PaletteRow } from '@/palette/palette-entries';
import { Snippet } from '@/palette/PaletteChatResults';

export type ProjectHitRow = PaletteRow & { found: ProjectSearchHit };

/* `provider` is the CLI of the chat a message stands in, null for a chat this window knows none of. */
export function ProjectHitItem({ row, provider, onRun }: { row: ProjectHitRow; provider: AgentKind | null; onRun(row: ProjectHitRow): void }) {
    const { t } = useTranslation('shell');
    const { found } = row;

    return (
        <CommandPalette.Item
            value={row}
            icon={iconOf(found, provider)}
            trailing={
                <span className="flex items-center gap-3 text-xs text-text-faint">
                    <span className="max-w-72 truncate">{detailOf(found, t)}</span>
                    {found.type === 'commit' && <span className="font-mono">{found.shortHash}</span>}
                    <RelativeTime at={found.at} tooltip={false} />
                </span>
            }
            onClick={() => onRun(row)}
        >
            <Snippet hit={found} />
        </CommandPalette.Item>
    );
}

/* The kind a group of hits is of, with the way to all of them when the group holds back some. */
export function KindLabel({ name, more, onShowAll }: { name: string; more: string | null; onShowAll(): void }) {
    const { t } = useTranslation('shell');

    return (
        <span className="flex items-center justify-between gap-3">
            <span>{name}</span>
            {more !== null && (
                // The filters do the same for the keyboard, one Tab away, and the field keeps the keys on a click.
                <button type="button" tabIndex={-1} className="hover:text-text" onMouseDown={(event) => event.preventDefault()} onClick={onShowAll}>
                    {t('palette.project.showAll', { total: more })}
                </button>
            )}
        </span>
    );
}

function iconOf(hit: ProjectSearchHit, provider: AgentKind | null): ReactNode {
    switch (hit.type) {
        case 'message':
            return hit.openedBy === undefined && provider !== null ? (
                <CliMark kind={provider} size={14} />
            ) : (
                <Icon icon={hit.openedBy === undefined ? MessageSquare : Bot} size={14} />
            );
        case 'result':
            return <Icon icon={Bot} size={14} />;
        case 'plan':
            return <Icon icon={ListChecks} size={14} />;
        case 'artifact':
            return <Icon icon={kindIcon(hit.kind)} size={14} />;
        case 'commit':
            return <Icon icon={GitCommitHorizontal} size={14} />;
    }
}

function detailOf(hit: ProjectSearchHit, t: TFunction<'shell'>): string {
    const named = (title: string): string => (title === '' ? t('palette.untitledChat') : title);

    switch (hit.type) {
        case 'message':
        case 'result':
            return hit.openedBy === undefined ? named(hit.title) : t('palette.project.agentFor', { agent: named(hit.title), chat: named(hit.openedBy) });
        case 'plan': {
            const chat = named(hit.chatTitle);

            // The step stands in the row, so the plan it is of comes in place of how far it is.
            if (hit.stepId !== undefined) {
                return t('palette.project.stepOf', { plan: hit.title, chat });
            }

            return hit.total > 0 && hit.finished === hit.total
                ? t('palette.project.planDone', { chat })
                : t('palette.project.planProgress', { finished: formatNumber(hit.finished), total: formatNumber(hit.total), chat });
        }
        case 'artifact':
            return hit.chatTitle === undefined
                ? t('palette.project.version', { version: formatNumber(hit.version) })
                : t('palette.project.versionFrom', { version: formatNumber(hit.version), chat: named(hit.chatTitle) });
        case 'commit':
            return hit.chats[0] === undefined ? '' : named(hit.chats[0]);
    }
}
