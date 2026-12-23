import { useEditorSelection, useLocale, useStorage, views } from '@ruimte/extension/client';
import { Banner, Button, IconButton, Pill, ScrollArea, Spinner } from '@ruimte/extension/ui';
import { useState } from 'react';
import type { Overview, ProjectAt, Scope } from '../server/types';
import { isTestFile } from '../shared/test-files';
import { CursorIcon, PlayIcon, StopIcon, TerminalIcon, WarningIcon } from './icons';
import { Message } from './Message';
import { run, runAt, stop } from './runs';
import { FileRows } from './TestRows';
import { countOf, treeOf } from './tree';

function useScopeName(): (scope: Scope) => string {
    const { t } = useLocale();

    return (scope) => {
        if (scope.kind === 'all') {
            return t('run.all');
        }

        return scope.kind === 'file' ? (scope.path.split('/').at(-1) ?? scope.path) : scope.name;
    };
}

function Summary({ overview }: { overview: Overview }) {
    const { t, format } = useLocale();
    const scopeName = useScopeName();
    const counts = countOf(overview.results);
    const { running, last } = overview;

    if (running !== null) {
        return (
            <p className="testbench-summary" role="status">
                <Spinner size={12} />
                <span>{t('run.running', { scope: scopeName(running.scope) })}</span>
            </p>
        );
    }

    if (last === null) {
        return null;
    }

    return (
        <p className="testbench-summary" role="status">
            <span className={counts.failed > 0 ? 'testbench-failed' : undefined}>{t('count.failed', { count: counts.failed })}</span>
            <span>{t('count.passed', { count: counts.passed })}</span>
            {counts.skipped > 0 && <span>{t('count.skipped', { count: counts.skipped })}</span>}
            <span className="testbench-faint">
                {t(last.outcome === 'stopped' ? 'run.stopped' : 'run.ended', {
                    scope: scopeName(last.scope),
                    at: format.formatMoment(last.finishedAt)
                })}
            </span>
        </p>
    );
}

export function Tests({ project, overview }: { project: ProjectAt; overview: Overview }) {
    const { t } = useLocale();
    const selection = useEditorSelection();
    const [failingOnly, setFailingOnly] = useStorage('failingOnly', false, 'computer');
    const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
    const { files, results, running, last, terminal, truncated } = overview;
    const tree = treeOf(files, results, failingOnly);
    const hasTests = files.length > 0 || results.length > 0;
    const underCursor = selection !== null && isTestFile(selection.path) ? selection : null;

    return (
        <>
            <div className="testbench-bar">
                {running === null ? (
                    <Button size="sm" variant="primary" disabled={!hasTests} onClick={() => void run(project, { kind: 'all' })}>
                        <PlayIcon />
                        {t('action.runAll')}
                    </Button>
                ) : (
                    <Button size="sm" variant="secondary" onClick={() => void stop(project)}>
                        <StopIcon />
                        {t('run.stop')}
                    </Button>
                )}
                <IconButton
                    size="sm"
                    label={t('action.runTest')}
                    disabled={underCursor === null || running !== null}
                    onClick={() => underCursor !== null && void runAt(project, underCursor.path, underCursor.line)}
                >
                    <CursorIcon />
                </IconButton>
                {terminal !== null && (
                    <IconButton size="sm" label={t('run.terminal')} onClick={() => views.open(terminal)}>
                        <TerminalIcon />
                    </IconButton>
                )}
                <span className="testbench-space" />
                {results.length > 0 && (
                    <Pill tone={failingOnly ? 'accent' : 'muted'} pressed={failingOnly} onClick={() => setFailingOnly(!failingOnly)}>
                        {t('filter.failing')}
                    </Pill>
                )}
            </div>
            <Summary overview={overview} />
            {running === null && last?.outcome === 'broken' && (
                <div className="testbench-broken">
                    <Banner icon={WarningIcon} tone="error" placement="inline" message={t('run.broken', { code: last.exitCode ?? '?' })} />
                    <p>{t('run.brokenHint')}</p>
                    {last.tail !== '' && <pre className="testbench-output">{last.tail}</pre>}
                </div>
            )}
            {!hasTests && <Message title={t('empty.title')} body={t('empty.body')} />}
            {hasTests && tree.length === 0 && (
                <Message title={t('empty.noFailures')} body={t('empty.noFailuresBody')} action={{ title: t('filter.all'), run: () => setFailingOnly(false) }} />
            )}
            {tree.length > 0 && (
                <ScrollArea className="testbench-scroll">
                    <ul className="testbench-tree" aria-label={t('panel.title')}>
                        {tree.map((file) => (
                            <FileRows
                                key={file.path}
                                file={file}
                                bench={{
                                    project,
                                    isRunning: running !== null,
                                    isOpen: (id, initially) => toggled[id] ?? initially,
                                    toggle: (id, open) => setToggled({ ...toggled, [id]: open })
                                }}
                            />
                        ))}
                    </ul>
                    {truncated && <p className="testbench-faint testbench-more">{t('panel.truncated')}</p>}
                </ScrollArea>
            )}
        </>
    );
}
