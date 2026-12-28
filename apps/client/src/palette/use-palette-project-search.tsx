import { Button, Icon, Kbd, KEY_SHORTCUTS, messageOf, Segmented } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import { PROJECT_SEARCH_KINDS, type ProjectSearchKind } from '@ruimte/contracts';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useChatsById } from '@/chat-offer/chat-chooser';
import { openProjectHit } from '@/palette/open-project-hit';
import { externalMatching, resumeExternal, useExternalSessions } from '@/palette/palette-chats';
import type { PaletteContext, PaletteGroup, PaletteModeView } from '@/palette/palette-entries';
import { hitId, useProjectSearch, type KindState } from '@/palette/palette-project-search';
import { ExternalItem, ExternalLabel, FooterFailures, type ExternalRow } from '@/palette/PaletteChatResults';
import { KindLabel, ProjectHitItem, type ProjectHitRow } from '@/palette/PaletteProjectResults';
import { agentName } from '@/processes/format';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';

// What one kind shows while every kind is up, so the last one is still near the first.
const GROUP_LIMIT = 3;

type Filter = 'all' | ProjectSearchKind;
type Row = ProjectHitRow | ExternalRow;

/* Everything of the project a query finds, a group per kind. `connected` is false while its machine is away. */
export function usePaletteProjectSearch(context: PaletteContext, enabled: boolean, connected: boolean): PaletteModeView<Row> {
    const { t } = useTranslation(['shell']);
    const { open, query, close } = context;
    const [filter, setFilter] = useState<Filter>('all');
    const currentProjectId = useProject((s) => s.current?.projectId ?? null);
    const currentEndpointId = useProject((s) => s.currentEndpointId);
    const projectId = enabled && open && connected ? currentProjectId : null;
    const found = useProjectSearch(projectId, query);
    const externalAll = useExternalSessions(projectId);
    const chatsById = useChatsById();

    const all = filter === 'all';
    const kinds: readonly ProjectSearchKind[] = all ? PROJECT_SEARCH_KINDS : [filter];
    const nameOf = (kind: ProjectSearchKind): string => t(`palette.project.kinds.${kind}`);
    const namesOf = (named: readonly ProjectSearchKind[]): string => named.map(nameOf).join(', ');

    const matching = projectId !== null && (all || filter === 'chats') ? externalMatching(externalAll.sessions, query) : [];
    const external = all ? matching.slice(0, GROUP_LIMIT) : matching;

    const groups: PaletteGroup<Row>[] = kinds.map((kind) => {
        const { hits } = found[kind];

        return {
            value: kind,
            label: (
                <KindLabel
                    name={nameOf(kind)}
                    more={all && hits.length > GROUP_LIMIT ? (countOf(found[kind]) ?? formatNumber(hits.length)) : null}
                    onShowAll={() => setFilter(kind)}
                />
            ),
            items: (all ? hits.slice(0, GROUP_LIMIT) : hits).map((hit) => ({ id: hitId(hit), found: hit }))
        };
    });
    groups.push({
        value: 'external',
        label: <ExternalLabel />,
        items: external.map((session) => ({ id: `${session.provider}:${session.sessionId}`, session }))
    });

    const run = (row: Row): void => {
        close();

        if ('session' in row) {
            resumeExternal(row.session).catch((e: unknown) =>
                useToasts.getState().show({ kind: 'error', title: t('palette.resumeFailed'), description: messageOf(e) })
            );
        } else if (currentEndpointId !== null) {
            openProjectHit(currentEndpointId, row.found);
        }
    };

    const typed = query.trim() !== '';
    const busy = kinds.filter((kind) => found[kind].busy);
    const broken = kinds.filter((kind) => found[kind].failure !== null);
    const unread = kinds.flatMap((kind) => found[kind].failed);
    const total = kinds.reduce((sum, kind) => sum + found[kind].hits.length, 0) + matching.length;
    const more = kinds.some((kind) => found[kind].truncated);
    const externalFailures =
        externalAll.failure !== null ? [externalAll.failure] : externalAll.failed.map((failed) => `${agentName(failed.provider)}: ${failed.reason}`);

    const status = (() => {
        if (!connected) {
            return t('palette.project.offline');
        }

        if (!typed) {
            return t('palette.project.typeToSearch');
        }

        if (busy.length > 0) {
            return t('palette.project.searching', { kinds: namesOf(busy) });
        }

        if (total > 0 || broken.length > 0) {
            return null;
        }

        return all ? (
            <span className="flex items-center justify-between gap-3">
                {t('palette.project.noMatch')}
                <Button size="sm" onClick={() => useUi.getState().openFindInFiles(query)}>
                    {t('palette.commands.findInFiles')}
                </Button>
            </span>
        ) : (
            t('palette.project.noMatchInKind', { kind: nameOf(filter) })
        );
    })();

    return {
        groups,
        item: (row) =>
            'session' in row ? (
                <ExternalItem key={row.id} row={row} session={row.session} onRun={run} />
            ) : (
                <ProjectHitItem
                    key={row.id}
                    row={row}
                    provider={row.found.type === 'message' ? (chatsById.get(row.found.chatId)?.provider ?? null) : null}
                    onRun={run}
                />
            ),
        back: () => (all ? useUi.getState().setPaletteMode('default') : setFilter('all')),
        leading: <Icon icon={Search} size={14} className="shrink-0 text-accent" />,
        trailing: busy.length > 0 && <div className="progress-line absolute inset-x-0 bottom-0" role="progressbar" aria-label={t('palette.searching')} />,
        filters: (
            <Segmented
                size="sm"
                label={t('palette.project.filter')}
                value={filter}
                onValueChange={setFilter}
                options={[
                    { id: 'all' as Filter, label: t('palette.project.all') },
                    ...PROJECT_SEARCH_KINDS.map((kind) => {
                        const count = typed ? countOf(found[kind]) : null;

                        return { id: kind, label: count === null ? nameOf(kind) : `${nameOf(kind)} ${count}` };
                    })
                ]}
            />
        ),
        status,
        footer: (
            <>
                <span>
                    {total === 0 ? t('palette.nothingYet') : t('palette.project.results', { count: total, total: `${formatNumber(total)}${more ? '+' : ''}` })}
                    {broken.length > 0 && (
                        <span role="alert">
                            <FooterFailures
                                label={t('palette.project.kindFailed', { kinds: namesOf(broken) })}
                                reasons={broken.map((kind) => `${nameOf(kind)}: ${found[kind].failure}`)}
                            />
                        </span>
                    )}
                    {unread.length > 0 && (
                        <FooterFailures
                            label={t('palette.project.partFailed', { count: unread.length })}
                            reasons={unread.map((part) => `${part.title === '' ? t('palette.untitledChat') : part.title}: ${part.reason}`)}
                        />
                    )}
                    {externalFailures.length > 0 && <FooterFailures label={t('palette.externalFailed')} reasons={externalFailures} />}
                </span>
                <span className="grow" />
                <span>
                    <Kbd shortcut={KEY_SHORTCUTS.enter} variant="inline" /> {t('palette.project.enterHint')}{' '}
                    <Kbd shortcut={KEY_SHORTCUTS.backspace} variant="inline" /> {t('palette.grepBackHint')}
                </span>
            </>
        )
    };
}

/* How many were found, null while that is not known for what is in the field now. */
function countOf({ hits, truncated, busy, failure }: KindState): string | null {
    return busy || failure !== null ? null : `${formatNumber(hits.length)}${truncated ? '+' : ''}`;
}
