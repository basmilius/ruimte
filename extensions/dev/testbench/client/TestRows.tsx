import { files, useLocale } from '@ruimte/extension/client';
import { Button, IconButton, ListRow } from '@ruimte/extension/ui';
import { useState, type ReactNode } from 'react';
import type { ProjectAt, TestResult, TestState } from '../server/types';
import { ChevronIcon, PlayIcon } from './icons';
import { askAgent, run, tellFailure } from './runs';
import { StateIcon } from './StateIcon';
import { stateOf, type Branch, type FileBranch } from './tree';

export interface BenchState {
    readonly project: ProjectAt;
    readonly isRunning: boolean;
    isOpen(id: string, initially: boolean): boolean;
    toggle(id: string, open: boolean): void;
}

interface RowProps {
    readonly depth: number;
    readonly state: TestState | null;
    readonly title: string;
    readonly tooltip?: string;
    readonly detail?: string;

    /** Undefined for a row with nothing under it. */
    readonly isOpen?: boolean;

    readonly onToggle?: () => void;
    readonly children?: ReactNode;
}

async function open(path: string): Promise<void> {
    const opened = await files.open(path);

    if (!opened.ok) {
        tellFailure(opened.error.message);
    }
}

function Row({ depth, state, title, tooltip, detail, isOpen, onToggle, children }: RowProps) {
    const { t } = useLocale();

    return (
        <ListRow variant="inset" className="testbench-row" style={{ paddingInlineStart: 4 + depth * 14 }}>
            <button type="button" className="testbench-row-main" aria-expanded={isOpen} disabled={onToggle === undefined} title={tooltip} onClick={onToggle}>
                <span className={`testbench-chevron${isOpen ? ' testbench-chevron-open' : ''}`}>
                    {isOpen !== undefined && <ChevronIcon width={12} height={12} />}
                </span>
                <StateIcon state={state} label={t(`state.${state ?? 'unknown'}`)} />
                <span className="testbench-name">{title}</span>
                {detail !== undefined && <span className="testbench-faint">{detail}</span>}
            </button>
            {children}
        </ListRow>
    );
}

function RunButton({ label, isRunning, onRun }: { label: string; isRunning: boolean; onRun: () => void }) {
    return (
        <IconButton size="xs" className="testbench-run" label={label} disabled={isRunning} onClick={onRun}>
            <PlayIcon width={12} height={12} />
        </IconButton>
    );
}

function Failure({ result, project }: { result: TestResult; project: ProjectAt }) {
    const { t } = useLocale();
    const [isAsking, setIsAsking] = useState(false);
    const line = result.failedAt ?? result.line;

    const ask = async () => {
        setIsAsking(true);

        try {
            await askAgent(project, result.id);
        } finally {
            setIsAsking(false);
        }
    };

    return (
        <div className="testbench-failure">
            <pre className="testbench-output">{result.output === '' ? t('failure.noOutput') : result.output}</pre>
            <div className="testbench-actions">
                <Button size="xs" variant="secondary" disabled={isAsking} onClick={() => void ask()}>
                    {t('failure.ask')}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => void open(result.file)}>
                    {line === null ? t('failure.open') : t('failure.openLine', { line })}
                </Button>
            </div>
        </div>
    );
}

function BranchRows({ branch, depth, bench }: { branch: Branch; depth: number; bench: BenchState }) {
    const { t, format } = useLocale();
    const { project, isRunning } = bench;

    if (branch.kind === 'suite') {
        const isOpen = bench.isOpen(branch.id, true);

        return (
            <li>
                <Row depth={depth} state={stateOf(branch.counts)} title={branch.name} isOpen={isOpen} onToggle={() => bench.toggle(branch.id, !isOpen)} />
                {isOpen && (
                    <ul>
                        {branch.branches.map((each) => (
                            <BranchRows key={each.id} branch={each} depth={depth + 1} bench={bench} />
                        ))}
                    </ul>
                )}
            </li>
        );
    }

    const { result } = branch;
    const isFailed = result.state === 'failed';
    const isOpen = isFailed ? bench.isOpen(branch.id, false) : undefined;
    const duration =
        result.durationMs === null || result.state === 'skipped'
            ? undefined
            : result.durationMs < 1000
              ? `${format.formatNumber(Math.round(result.durationMs))} ms`
              : format.formatDuration(result.durationMs);

    return (
        <li>
            <Row
                depth={depth}
                state={result.state}
                title={result.name}
                tooltip={result.message ?? result.name}
                detail={duration}
                isOpen={isOpen}
                onToggle={isFailed ? () => bench.toggle(branch.id, !isOpen) : undefined}
            >
                <RunButton
                    label={t('action.runNamed', { name: result.name })}
                    isRunning={isRunning}
                    onRun={() => void run(project, { kind: 'test', path: result.file, name: result.name })}
                />
            </Row>
            {isOpen && <Failure result={result} project={project} />}
        </li>
    );
}

export function FileRows({ file, bench }: { file: FileBranch; bench: BenchState }) {
    const { t } = useLocale();
    const hasTests = file.branches.length > 0;
    const isOpen = hasTests ? bench.isOpen(file.path, file.counts.failed > 0) : undefined;
    const name = file.path.split('/').at(-1) ?? file.path;
    const total = file.counts.passed + file.counts.failed + file.counts.skipped;

    return (
        <li>
            <Row
                depth={0}
                state={stateOf(file.counts)}
                title={name}
                tooltip={file.path}
                detail={total === 0 ? undefined : `${file.counts.passed}/${total}`}
                isOpen={isOpen}
                onToggle={hasTests ? () => bench.toggle(file.path, !isOpen) : undefined}
            >
                <RunButton
                    label={t('action.runNamed', { name })}
                    isRunning={bench.isRunning}
                    onRun={() => void run(bench.project, { kind: 'file', path: file.path })}
                />
            </Row>
            {isOpen && (
                <ul>
                    {file.branches.map((branch) => (
                        <BranchRows key={branch.id} branch={branch} depth={1} bench={bench} />
                    ))}
                </ul>
            )}
        </li>
    );
}
