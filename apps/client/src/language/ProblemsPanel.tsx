import type { EditorPosition } from '@adecore/editor';
import { problemFilter, type ProblemCounts, type ProblemFile } from '@adecore/editor-react';
import { pathToFileUri } from '@adecore/lsp';
import { Button, ButtonGroup, Icon, IconButton, Input, PanelEmpty, ScrollArea } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import { resolveStoredPath, type LanguageServerStatus } from '@ruimte/contracts';
import { ScanSearch, Search } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { oneLine, outsideBlock } from '@/chat-offer/outside-text';
import { offerSelection } from '@/chat-offer/selection-to-chat';
import { basenameOf } from '@/paths/file-path';
import { useEndpointId } from '@/state/current-endpoint';
import { useProject } from '@/state/project';
import { PanelHeaderActions, PanelHeaderSlot } from '@/surface/PanelHeaderSlot';
import { useMachineAnswers } from '@/transport/features';
import { ProblemsScene } from '@/ui/EmptyScenes';
import { SEVERITIES, SEVERITY_COLORS, SEVERITY_ICONS, type Severity } from './problem-severity';
import { ProblemFileRows } from './ProblemFileRows';
import { report } from './server-status';
import { offersWorkspaceProblems } from './status-view';
import { useWindowProject } from './window-project';

const NONE: readonly ProblemFile[] = [];
const NO_COUNTS: ProblemCounts = { error: 0, warning: 0, info: 0 };

const NO_STATUSES: readonly LanguageServerStatus[] = [];

/* The problems drawn at first, and how many more each time the list nears its end. */
const ROWS_STEP = 200;
const NEAR_END_PX = 1_000;

/* What a store has to subscribe to while there is no language project. */
function neverChanges(): () => void {
    return () => undefined;
}

/* The first files that together hold at least `limit` problems. */
function filesUpTo(files: readonly ProblemFile[], limit: number): readonly ProblemFile[] {
    let rows = 0;

    for (const [index, file] of files.entries()) {
        rows += file.rows.length;

        if (rows >= limit) {
            return files.slice(0, index + 1);
        }
    }

    return files;
}

/*
 * The problems every language server reports for the files of the project that are open, a file at a time,
 * worst first. Files nobody has open appear after a whole-project check, which a person asks for and which
 * only servers that report for the whole project answer. A press on a problem opens its file at the line.
 */
export function ProblemsPanel() {
    const { t } = useTranslation(['panels', 'chat']);
    const endpointId = useEndpointId();
    const folder = useProject((state) => state.current?.folder ?? null);
    const project = useWindowProject();
    const language = project?.language ?? null;
    // Once a frame, since a check of the whole project reports every file on its own.
    const subscribe = language?.problems.subscribeFrame ?? neverChanges;
    const files = useSyncExternalStore(subscribe, language?.problems.getSnapshot ?? (() => NONE));
    const counts = useSyncExternalStore(subscribe, language?.problems.getCounts ?? (() => NO_COUNTS));
    const tracker = project?.status ?? null;
    const statuses = useSyncExternalStore(
        (listener) => tracker?.subscribe(listener) ?? (() => undefined),
        () => tracker?.getSnapshot() ?? NO_STATUSES
    );
    const canCheckProject = useMachineAnswers(endpointId, 'language.workspaceProblems') && offersWorkspaceProblems(statuses);
    const [checking, setChecking] = useState(false);
    const [checked, setChecked] = useState(false);
    const [filter, setFilter] = useState('');
    const [hidden, setHidden] = useState<ReadonlySet<Severity>>(new Set());
    const [rowLimit, setRowLimit] = useState(ROWS_STEP);
    const narrow = problemFilter({ text: filter, hidden });
    const shown = narrow(files);
    const drawn = filesUpTo(shown, rowLimit);

    function toggle(severity: Severity): void {
        const next = new Set(hidden);
        if (!next.delete(severity)) {
            next.add(severity);
        }
        setHidden(next);
    }

    function drawMoreNearEnd({ scrollHeight, scrollTop, clientHeight }: HTMLElement): void {
        if (drawn.length < shown.length && scrollHeight - scrollTop - clientHeight < NEAR_END_PX) {
            setRowLimit(rowLimit + ROWS_STEP);
        }
    }

    async function checkProject(): Promise<void> {
        if (language === null || checking) {
            return;
        }

        setChecking(true);

        try {
            await language.pullWorkspaceProblems('');
            setChecked(true);
        } catch (error) {
            report(error, t);
        } finally {
            setChecking(false);
        }
    }

    function open(path: string, position: EditorPosition): void {
        const absolute = folder === null ? null : resolveStoredPath(folder, path);
        if (absolute !== null) {
            language?.jumpTo({ uri: pathToFileUri(absolute), position });
        }
    }

    /* The message comes from a language server and quotes the code, so it goes in the block and not beside it. */
    function addToChat(path: string, position: EditorPosition, message: string, at: { x: number; y: number }): void {
        const absolute = folder === null ? null : resolveStoredPath(folder, path);

        if (absolute === null) {
            return;
        }

        const place = `${position.line + 1}:${position.character + 1}`;

        offerSelection(
            {
                block: outsideBlock(t('chat:selection.problemAt', { place: `${oneLine(path)}:${place}` }), message, 'start'),
                label: `${basenameOf(path)}:${place}`,
                source: { path: absolute }
            },
            at
        );
    }

    return (
        <>
            <PanelHeaderSlot>
                <PanelHeaderActions>
                    {canCheckProject && (
                        <ButtonGroup>
                            <IconButton
                                icon={ScanSearch}
                                size="xs"
                                busy={checking}
                                label={t('problems.workspace')}
                                tooltip={t('problems.workspaceHint')}
                                onClick={() => void checkProject()}
                            />
                        </ButtonGroup>
                    )}
                    <ButtonGroup>
                        {SEVERITIES.map((severity) => (
                            <button
                                key={severity}
                                type="button"
                                aria-pressed={!hidden.has(severity)}
                                className={`inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs hover:bg-surface-hover ${hidden.has(severity) ? 'opacity-50' : ''}`}
                                onClick={() => toggle(severity)}
                            >
                                <Icon icon={SEVERITY_ICONS[severity]} size={12} className={SEVERITY_COLORS[severity]} />
                                <span aria-label={t(`problems.${severity}`, { count: counts[severity], formatted: formatNumber(counts[severity]) })}>
                                    {formatNumber(counts[severity])}
                                </span>
                            </button>
                        ))}
                    </ButtonGroup>
                </PanelHeaderActions>
            </PanelHeaderSlot>
            {files.length === 0 ? (
                <PanelEmpty
                    scene={<ProblemsScene />}
                    title={t('problems.emptyTitle')}
                    action={
                        canCheckProject && !checked ? (
                            <Button size="sm" variant="secondary" disabled={checking} onClick={() => void checkProject()}>
                                <Icon icon={ScanSearch} size={14} /> {t('problems.workspace')}
                            </Button>
                        ) : undefined
                    }
                >
                    {checked ? t('problems.emptyProject') : t('problems.empty')}
                </PanelEmpty>
            ) : (
                <div className="flex min-h-0 grow flex-col">
                    <div className="shrink-0 border-b border-border p-2">
                        <Input
                            size="sm"
                            icon={Search}
                            className="w-full"
                            value={filter}
                            placeholder={t('problems.filter')}
                            spellCheck={false}
                            onChange={(event) => setFilter(event.target.value)}
                        />
                    </div>
                    <ScrollArea className="grow" viewportClassName="pb-2" onScroll={(event) => drawMoreNearEnd(event.currentTarget)}>
                        {shown.length === 0 && <div className="px-3 py-4 text-center text-xs text-text-muted">{t('problems.nothingMatches')}</div>}
                        {drawn.map((file) => (
                            <ProblemFileRows key={file.path} file={file} onOpen={open} onAddToChat={addToChat} />
                        ))}
                    </ScrollArea>
                </div>
            )}
        </>
    );
}
