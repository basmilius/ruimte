import { agents, canvas, files, getServer, host, Markdown, useLocale, useViews, views, type Result } from '@ruimte/extension/client';
import { Banner, Button, Field, FormError, Input, Pill, Spinner, TextArea } from '@ruimte/extension/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Api, Survey } from '../server';
import type { Checklist } from '../shared/checklist';
import { draftNotes, isVersion, pushCommands, readChange, tagFor, type Repository } from '../shared/release';
import { pictureOf, stepsDone, type Draft, type DraftHandle } from './draft';
import { notesInAnswer, POLISH_PROMPT } from './polish';

type Work = 'polish' | 'changelog' | 'branch' | 'report' | 'canvas';

function today(): string {
    const now = new Date();

    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

export function DraftView({ repository, survey, draft, handle }: { repository: Repository; survey: Survey; draft: Draft; handle: DraftHandle }) {
    const { t } = useLocale();
    const allViews = useViews();
    const [working, setWorking] = useState<Work | null>(null);
    const [problem, setProblem] = useState<{ work: Work; text: string } | null>(null);
    const [isPreviewing, setIsPreviewing] = useState(false);
    const polishing = useRef<AbortController | null>(null);
    const server = getServer<Api>();
    const versionIsFine = isVersion(draft.version);
    const isReady = versionIsFine && draft.notes.trim() !== '' && working === null;
    const releaseBranch = `release/${draft.version}`;
    const drafted = survey.commits.findIndex((commit) => commit.hash === draft.head);
    const newer = survey.commits.slice(0, drafted === -1 ? undefined : drafted);

    useEffect(() => () => polishing.current?.abort(), []);

    /** Runs one step at a time, and puts the reason under the step when it fails. */
    const run = async <Value,>(work: Work, step: () => Promise<Result<Value>>): Promise<Result<Value>> => {
        setWorking(work);
        setProblem(null);

        const answer = await step();
        setWorking(null);

        if (!answer.ok) {
            setProblem({ work, text: answer.error.message });
        }

        return answer;
    };

    const draftAgain = async () => {
        const [newest] = survey.commits;

        if (newest === undefined || !(await host.confirm({ title: { t: 'again.title' }, body: { t: 'again.body' } }))) {
            return;
        }

        handle.change(
            {
                notes: draftNotes(survey.commits.map(readChange)),
                head: newest.hash,
                commits: survey.commits.length,
                beforePolish: null
            },
            { follow: true }
        );
    };

    const polish = async () => {
        const controller = new AbortController();
        const before = draft.notes;
        polishing.current = controller;
        setWorking('polish');
        setProblem(null);

        const answer = await agents.run(POLISH_PROMPT, {
            context: [before, survey.commits.map((commit) => `${commit.shortHash} ${commit.subject}`).join('\n')],
            signal: controller.signal
        });

        polishing.current = null;
        setWorking(null);

        if (!answer.ok) {
            if (answer.error.code !== 'cancelled') {
                setProblem({ work: 'polish', text: answer.error.message });
            }

            return;
        }

        const notes = notesInAnswer(answer.value.text);

        if (notes === '') {
            setProblem({ work: 'polish', text: t('polish.empty') });

            return;
        }

        handle.change({ notes, beforePolish: before });
    };

    const commit = async () => {
        const isSure = await host.confirm({
            title: { t: 'changelog.confirm', values: { version: draft.version } },
            body: { t: 'changelog.confirmBody', values: { path: repository.changelog, branch: repository.branch ?? '' } }
        });

        if (!isSure) {
            return;
        }

        const { version, notes } = draft;

        const made = await run('changelog', () =>
            server.commitChangelog({ repository: repository.folder, path: repository.changelog, version, notes, date: today() })
        );

        if (made.ok) {
            handle.change({ commit: made.value, beforePolish: null }, { follow: true });
        }
    };

    const branch = async () => {
        const from = draft.commit?.hash;

        if (from === undefined) {
            return;
        }

        const made = await run('branch', () => server.makeBranch({ repository: repository.folder, name: releaseBranch, from }));

        if (made.ok) {
            handle.change({ branch: releaseBranch }, { follow: true });
        }
    };

    const publish = async () => {
        const published = await run('report', () => server.publish({ id: draft.id, version: draft.version, notes: draft.notes }));

        if (published.ok) {
            handle.change({ report: published.value.number }, { follow: true });
        }
    };

    const showDiagram = async () => {
        const known = allViews.find((view) => view.id === draft.diagram);

        if (known !== undefined) {
            views.open(known);

            return;
        }

        setProblem(null);
        const created = await views.create({ kind: 'diagram', name: t('diagram.title', { version: draft.version }) });

        if (!created.ok) {
            setProblem({ work: 'canvas', text: created.error.message });

            return;
        }

        const next = { ...draft, diagram: created.value.id };

        const drawn = await run('canvas', () =>
            server.follow({
                id: next.id,
                version: next.version,
                done: stepsDone(next),
                diagram: { view: created.value.id, picture: pictureOf(next, t) }
            })
        );

        if (!drawn.ok) {
            return;
        }

        if (drawn.value.diagram) {
            handle.change({ diagram: created.value.id });
        } else {
            setProblem({ work: 'canvas', text: t('diagram.gone') });
        }
    };

    const showChecklist = async () => {
        const there = await run('canvas', () => server.checklist(draft.id));

        if (!there.ok) {
            return;
        }

        if (there.value !== null) {
            canvas.reveal(there.value);

            return;
        }

        const made = await canvas.createNode<Checklist>('checklist', {
            data: { release: draft.id, version: draft.version, done: stepsDone(draft), extra: [] }
        });

        if (made.ok) {
            canvas.reveal(made.value);
        } else {
            setProblem({ work: 'canvas', text: made.error.code === 'no-canvas' ? t('checklist.noCanvas') : made.error.message });
        }
    };

    const startOver = async () => {
        if (await host.confirm({ title: { t: 'discard.title' }, body: { t: 'discard.body' }, danger: true })) {
            handle.discard();
        }
    };

    const openChangelog = async () => {
        const opened = await files.open(repository.changelog);

        if (!opened.ok) {
            host.notify(opened.error.message, { tone: 'error' });
        }
    };

    const stepProps = (work: Work) => ({
        isWorking: working === work,
        problem: problem?.work === work ? problem.text : null
    });

    return (
        <>
            <p className="slipway-hint">{t('draft.from', { count: draft.commits, since: draft.since ?? t('since.start') })}</p>
            {draft.commit === null && newer.length > 0 && (
                <Banner icon="circle-alert" tone="attention" placement="inline" message={t('newer', { count: newer.length })}>
                    <Button size="sm" variant="secondary" disabled={working !== null} onClick={() => void draftAgain()}>
                        {t('again.title')}
                    </Button>
                </Banner>
            )}
            <Field label={t('version.label')} error={versionIsFine ? undefined : t('version.invalid')}>
                <Input
                    value={draft.version}
                    disabled={working !== null || draft.commit !== null}
                    onChange={(event) => handle.change({ version: event.target.value.trim() })}
                    onBlur={() => versionIsFine && handle.change({}, { follow: true })}
                />
            </Field>
            <Field label={t('notes.label')} hint={t('notes.hint')}>
                <TextArea
                    className="slipway-notes"
                    mono
                    resize="vertical"
                    value={draft.notes}
                    disabled={working === 'polish' || working === 'changelog'}
                    onChange={(event) => handle.change({ notes: event.target.value, beforePolish: null })}
                />
            </Field>
            <div className="slipway-actions">
                {working === 'polish' ? (
                    <Button variant="secondary" size="sm" onClick={() => polishing.current?.abort()}>
                        <Spinner size={14} /> {t('polish.stop')}
                    </Button>
                ) : (
                    <Button variant="secondary" size="sm" disabled={working !== null || draft.notes.trim() === ''} onClick={() => void polish()}>
                        {t('polish.run')}
                    </Button>
                )}
                {draft.beforePolish !== null && (
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={working !== null}
                        onClick={() => handle.change({ notes: draft.beforePolish ?? '', beforePolish: null })}
                    >
                        {t('polish.undo')}
                    </Button>
                )}
                <Button variant="ghost" size="sm" aria-expanded={isPreviewing} onClick={() => setIsPreviewing(!isPreviewing)}>
                    {t(isPreviewing ? 'notes.hidePreview' : 'notes.preview')}
                </Button>
            </div>
            {isPreviewing && (
                <div className="slipway-preview">
                    <Markdown text={draft.notes} />
                </div>
            )}
            {problem?.work === 'polish' && <FormError>{problem.text}</FormError>}

            <section className="slipway-steps" aria-label={t('steps')}>
                <StepRow
                    title={t('step.changelog')}
                    detail={draft.commit === null ? repository.changelog : draft.commit.hash.slice(0, 7)}
                    {...stepProps('changelog')}
                >
                    {draft.commit === null ? (
                        <Button size="sm" variant="primary" disabled={!isReady} onClick={() => void commit()}>
                            {t('changelog.run')}
                        </Button>
                    ) : (
                        <Button size="sm" variant="ghost" onClick={() => void openChangelog()}>
                            {t('open')}
                        </Button>
                    )}
                </StepRow>
                <StepRow title={t('step.branch')} detail={draft.branch ?? (draft.commit === null ? t('branch.after') : releaseBranch)} {...stepProps('branch')}>
                    {draft.branch === null ? (
                        <Button size="sm" variant="secondary" disabled={working !== null || draft.commit === null} onClick={() => void branch()}>
                            {t('branch.run')}
                        </Button>
                    ) : (
                        <Pill size="sm">{t('done')}</Pill>
                    )}
                </StepRow>
                <StepRow
                    title={t('step.report')}
                    detail={draft.report === null ? t('report.detail') : t('report.version', { number: draft.report })}
                    {...stepProps('report')}
                >
                    <Button size="sm" variant="secondary" disabled={!isReady} onClick={() => void publish()}>
                        {draft.report === null ? t('report.run') : t('report.again')}
                    </Button>
                </StepRow>
                <StepRow title={t('canvas.title')} detail={t('canvas.detail')} {...stepProps('canvas')}>
                    <Button size="sm" variant="secondary" disabled={working !== null} onClick={() => void showDiagram()}>
                        {t('diagram.run')}
                    </Button>
                    <Button size="sm" variant="secondary" disabled={working !== null} onClick={() => void showChecklist()}>
                        {t('checklist.run')}
                    </Button>
                </StepRow>
            </section>
            {draft.commit !== null && <PushGuide repository={repository} draft={draft} commit={draft.commit} />}
            <Button variant="ghost" size="sm" disabled={working !== null} onClick={() => void startOver()}>
                {draft.commit === null ? t('discard.title') : t('discard.next')}
            </Button>
        </>
    );
}

function StepRow({
    title,
    detail,
    isWorking,
    problem,
    children
}: {
    title: string;
    detail: string;
    isWorking: boolean;
    problem: string | null;
    children: ReactNode;
}) {
    return (
        <div className="slipway-step">
            <div className="slipway-row">
                <div className="slipway-grow">
                    <div>{title}</div>
                    <div className="slipway-hint">{detail}</div>
                </div>
                {isWorking ? <Spinner size={16} /> : children}
            </div>
            {problem !== null && <FormError>{problem}</FormError>}
        </div>
    );
}

function PushGuide({ repository, draft, commit }: { repository: Repository; draft: Draft; commit: NonNullable<Draft['commit']> }) {
    const { t } = useLocale();

    const commands = pushCommands({
        hash: commit.hash,
        branch: commit.branch,
        releaseBranch: draft.branch,
        upstream: commit.upstream,
        tag: tagFor(draft.since, draft.version)
    });

    const copy = async () => {
        const copied = await host.copy(commands);
        host.notify(copied.ok ? { t: 'push.copied' } : copied.error.message, { tone: copied.ok ? 'neutral' : 'error' });
    };

    return (
        <section aria-label={t('push.title')}>
            <strong>{t('push.title')}</strong>
            <p className="slipway-hint">{t('push.body', { name: repository.name })}</p>
            <pre className="slipway-code">{commands}</pre>
            <Button size="sm" variant="secondary" onClick={() => void copy()}>
                {t('push.copy')}
            </Button>
        </section>
    );
}
