import type { EditorPosition } from '@adecore/editor';
import { countsOf, type ProblemFile } from '@adecore/editor-react';
import { codeLabelOf, severityOf } from '@adecore/editor-react/models';
import { pathToFileUri } from '@adecore/lsp';
import { Button, ButtonGroup, ContextMenu, Icon, IconButton, Input, PanelEmpty, ScrollArea } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import { resolveStoredPath, type LanguageServerStatus } from '@ruimte/contracts';
import { CircleX, Info, MessageSquarePlus, ScanSearch, Search, TriangleAlert } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { oneLine, outsideBlock } from '@/chat-offer/outside-text';
import { offerSelection } from '@/chat-offer/selection-to-chat';
import { basenameOf, dirnameOf } from '@/paths/file-path';
import { useEndpointId } from '@/state/current-endpoint';
import { useProject } from '@/state/project';
import { PanelHeaderActions, PanelHeaderSlot } from '@/surface/PanelHeaderSlot';
import { useMachineAnswers } from '@/transport/features';
import { ProblemsScene } from '@/ui/EmptyScenes';
import { report } from './server-status';
import { offersWorkspaceProblems } from './status-view';
import { useWindowProject } from './window-project';

const SEVERITIES = ['error', 'warning', 'info'] as const;
type Severity = (typeof SEVERITIES)[number];

const ICONS = { error: CircleX, warning: TriangleAlert, info: Info } as const;
const COLORS = { error: 'text-status-error', warning: 'text-status-needs-you', info: 'text-status-running' } as const;

const NONE: readonly ProblemFile[] = [];

const NO_STATUSES: readonly LanguageServerStatus[] = [];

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
    const files = useSyncExternalStore(language?.problems.subscribe ?? (() => () => undefined), language?.problems.getSnapshot ?? (() => NONE));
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
    const counts = countsOf(files);

    const needle = filter.trim().toLowerCase();
    const shown = files
        .map((file) => ({
            ...file,
            rows: file.rows.filter(
                (row) =>
                    !hidden.has(severityOf(row.diagnostic) as Severity) &&
                    (needle === '' || row.diagnostic.message.toLowerCase().includes(needle) || file.path.toLowerCase().includes(needle))
            )
        }))
        .filter((file) => file.rows.length > 0);

    function toggle(severity: Severity): void {
        const next = new Set(hidden);
        if (!next.delete(severity)) {
            next.add(severity);
        }
        setHidden(next);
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
                                <Icon icon={ICONS[severity]} size={12} className={COLORS[severity]} />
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
                    <ScrollArea className="grow" viewportClassName="pb-2">
                        {shown.length === 0 && <div className="px-3 py-4 text-center text-xs text-text-muted">{t('problems.nothingMatches')}</div>}
                        {shown.map((file) => {
                            const name = basenameOf(file.path);
                            const place = dirnameOf(file.path);
                            return (
                                <div key={file.path}>
                                    <div className="flex items-center gap-2 px-3 pt-2 pb-1 text-xs">
                                        <span className="font-medium">{name}</span>
                                        <span className="min-w-0 truncate font-mono text-text-faint">{place}</span>
                                        <span className="ml-auto shrink-0 rounded-full bg-surface-hover px-1.5 text-text-muted">
                                            {formatNumber(file.rows.length)}
                                        </span>
                                    </div>
                                    {file.rows.map((row, index) => {
                                        const severity = severityOf(row.diagnostic) as Severity;
                                        const { start } = row.diagnostic.range;
                                        const label = [codeLabelOf(row.diagnostic), row.server]
                                            .filter((part, at, all) => part !== '' && all.indexOf(part) === at)
                                            .join(' · ');
                                        return (
                                            <ContextMenu.Root key={index}>
                                                <ContextMenu.Trigger
                                                    render={<button type="button" />}
                                                    className="flex w-full items-start gap-2 px-3 py-1 text-left text-xs hover:bg-surface-hover"
                                                    onClick={() => open(file.path, start)}
                                                >
                                                    <Icon icon={ICONS[severity]} size={14} className={`mt-px shrink-0 ${COLORS[severity]}`} />
                                                    <span className="min-w-0 grow break-words">
                                                        {row.diagnostic.message.split('\n')[0]} <span className="text-text-faint">{label}</span>
                                                    </span>
                                                    <span className="shrink-0 font-mono text-text-faint">
                                                        {formatNumber(start.line + 1)}:{formatNumber(start.character + 1)}
                                                    </span>
                                                </ContextMenu.Trigger>
                                                <ContextMenu.Popup>
                                                    <ContextMenu.Item
                                                        onClick={(event) => {
                                                            const { left, top } = event.currentTarget.getBoundingClientRect();
                                                            const { message } = row.diagnostic;
                                                            addToChat(file.path, start, label === '' ? message : `${message}\n${label}`, { x: left, y: top });
                                                        }}
                                                    >
                                                        <Icon icon={MessageSquarePlus} size={14} /> {t('chat:selection.title')}
                                                    </ContextMenu.Item>
                                                </ContextMenu.Popup>
                                            </ContextMenu.Root>
                                        );
                                    })}
                                </div>
                            );
                        })}
                    </ScrollArea>
                </div>
            )}
        </>
    );
}
