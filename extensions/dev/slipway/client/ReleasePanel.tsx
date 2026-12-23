import { host, useEvent, useLocale, useProject, useServer, useStorage } from '@ruimte/extension/client';
import { Banner, Button, EmptyState, IconButton, ScrollArea, Select } from '@ruimte/extension/ui';
import { useDeferredValue, useState } from 'react';
import type { Api, Survey } from '../server';
import { useDrafts } from './draft';
import { DraftView } from './DraftView';
import { StartView } from './StartView';
import './slipway.css';

const OTHER = '\0other';

export default function ReleasePanel() {
    const project = useProject();
    const { t } = useLocale();

    if (project.folder === null) {
        return <EmptyState icon="folder">{t('empty.noFolder')}</EmptyState>;
    }

    return <Release key={project.id} />;
}

function Release() {
    const { t } = useLocale();
    const [folder, setFolder] = useStorage('repository', '.', 'project');
    const [starts, setStarts] = useState<Record<string, string>>({});
    const { drafts, handleOf } = useDrafts();
    const pins = { ...starts, ...Object.fromEntries(Object.entries(drafts).map(([each, draft]) => [each, draft.since])) };
    const server = useServer<Api>();
    const [reading, setReading] = useState(0);

    // Deferred, so the notes a person is typing stay on screen while other commits are read. As text, since `pins` is new each time.
    const question = JSON.stringify([folder, pins]);
    const asked = useDeferredValue(question);
    const parameters: Parameters<Api['survey']> = JSON.parse(asked);
    const surveyed = server.survey.use(...parameters);
    const busy = reading > 0 || asked !== question;

    const refresh = async () => {
        setReading((count) => count + 1);
        await server.survey.reload(...parameters);
        setReading((count) => count - 1);
    };

    // Paths alone are a change in the working tree, which moves no commit.
    useEvent('git.changed', ({ paths }) => {
        if (paths === null) {
            void refresh();
        }
    });

    if (!surveyed.ok) {
        return (
            <div className="slipway-panel">
                <Banner icon="circle-alert" tone="error" placement="inline" message={surveyed.error.message}>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void refresh()}>
                        {t('retry')}
                    </Button>
                </Banner>
                {Object.keys(starts).length > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => setStarts({})}>
                        {t('since.reset')}
                    </Button>
                )}
            </div>
        );
    }

    const survey = surveyed.value;
    const { repositories, repository } = survey;

    if (repository === null) {
        return <EmptyState icon="git-branch">{t('empty.noRepository')}</EmptyState>;
    }

    const handle = handleOf(repository.folder);

    return (
        <ScrollArea className="slipway-scroll">
            <div className="slipway-panel">
                <header className="slipway-header">
                    <div className="slipway-grow">
                        {repositories.length > 1 ? (
                            <Select
                                label={t('repository')}
                                value={repository.folder}
                                items={repositories.map((each) => ({ value: each.folder, label: each.name }))}
                                onValueChange={setFolder}
                            />
                        ) : (
                            <strong>{repository.name}</strong>
                        )}
                        <p className="slipway-hint">{repository.branch === null ? t('branch.none') : t('branch.on', { branch: repository.branch })}</p>
                    </div>
                    <IconButton icon="refresh-cw" label={t('refresh')} size="sm" busy={busy} disabled={busy} onClick={() => void refresh()} />
                </header>
                {repository.startsAbove && <p className="slipway-hint">{t('where.above', { path: repository.changelog })}</p>}
                {handle.draft === null ? (
                    <>
                        <Since survey={survey} onChoose={(since) => setStarts({ ...starts, [repository.folder]: since })} />
                        <StartView survey={survey} onStart={handle.start} />
                    </>
                ) : (
                    <DraftView key={handle.draft.id} repository={repository} survey={survey} draft={handle.draft} handle={handle} />
                )}
            </div>
        </ScrollArea>
    );
}

function Since({ survey, onChoose }: { survey: Survey; onChoose(since: string): void }) {
    const { t } = useLocale();
    const names = survey.since === null || survey.versions.includes(survey.since) ? survey.versions : [survey.since, ...survey.versions];

    const choose = async (value: string) => {
        if (value !== OTHER) {
            onChoose(value);

            return;
        }

        const typed = await host.prompt({ title: { t: 'since.ask' }, placeholder: { t: 'since.placeholder' } });

        if (typed !== null && typed.trim() !== '') {
            onChoose(typed.trim());
        }
    };

    return (
        <div className="slipway-row">
            <span>{t('since.label')}</span>
            <Select
                label={t('since.label')}
                placeholder={t('since.start')}
                value={survey.since}
                size="sm"
                items={[...names.map((name) => ({ value: name, label: name })), { value: OTHER, label: t('since.other') }]}
                onValueChange={(value) => void choose(value)}
            />
        </div>
    );
}
