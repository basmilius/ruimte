import { host, useLocale, useProject, useStorage } from '@ruimte/extension/client';
import { Banner, Button, IconButton, ScrollArea, Select, Spinner } from '@ruimte/extension/ui';
import { useState } from 'react';
import type { Place, Survey } from '../server';
import type { Repository } from '../shared/release';
import { useDrafts } from './draft';
import { DraftView } from './DraftView';
import { NoticeGlyph, RefreshGlyph } from './icons';
import { StartView } from './StartView';
import { useSurvey } from './useSurvey';
import { whyNot } from './words';
import './slipway.css';

const OTHER = '\0other';

export default function ReleasePanel() {
    const project = useProject();
    const { t } = useLocale();

    if (project.folder === null) {
        return <p className="slipway-empty">{t('empty.noFolder')}</p>;
    }

    return <Release key={project.id} place={{ id: project.id, folder: project.folder }} />;
}

function Release({ place }: { place: Place }) {
    const { t } = useLocale();
    const [folder, setFolder] = useStorage('repository', '.', 'project');
    const [starts, setStarts] = useState<Record<string, string>>({});
    const { drafts, handleOf } = useDrafts(place);
    const pins = { ...starts, ...Object.fromEntries(Object.entries(drafts).map(([each, draft]) => [each, draft.since])) };
    const { survey, busy, refresh } = useSurvey(place, folder, pins);

    if (survey.state === 'loading') {
        return (
            <p className="slipway-empty">
                <Spinner size={16} /> {t('loading')}
            </p>
        );
    }

    if (survey.state === 'failed' || !survey.answer.done) {
        const message = survey.state === 'failed' ? survey.message : survey.answer.done ? '' : whyNot(t, survey.answer);

        return (
            <div className="slipway-panel">
                <Banner icon={NoticeGlyph} tone="error" placement="inline" message={message}>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={refresh}>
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

    const { repositories, repository } = survey.answer.value;

    if (repository === null) {
        return <p className="slipway-empty">{t('empty.noRepository')}</p>;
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
                    <IconButton icon={RefreshGlyph} label={t('refresh')} size="sm" busy={busy} disabled={busy} onClick={refresh} />
                </header>
                <WhereNote repository={repository} />
                {handle.draft === null ? (
                    <>
                        <Since survey={survey.answer.value} onChoose={(since) => setStarts({ ...starts, [repository.folder]: since })} />
                        <StartView survey={survey.answer.value} onStart={handle.start} />
                    </>
                ) : (
                    <DraftView key={handle.draft.id} place={place} repository={repository} survey={survey.answer.value} draft={handle.draft} handle={handle} />
                )}
            </div>
        </ScrollArea>
    );
}

/** What differs when the repository starts above the project: its commits are of the whole, the changelog is of this folder. */
function WhereNote({ repository }: { repository: Repository }) {
    const { t } = useLocale();
    const path = repository.changelogInRepository;

    if (path === 'CHANGELOG.md') {
        return null;
    }

    return <p className="slipway-hint">{path === null ? t('where.unknown', { root: repository.root }) : t('where.above', { root: repository.root, path })}</p>;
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
