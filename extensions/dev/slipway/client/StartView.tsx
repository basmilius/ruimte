import { useLocale } from '@ruimte/extension/client';
import { Button, EmptyState, Field, Input, ListRow, Pill } from '@ruimte/extension/ui';
import { useState } from 'react';
import type { Survey } from '../server';
import { countGroups, draftNotes, isVersion, readChange, suggestVersion } from '../shared/release';
import type { Draft } from './draft';

export function StartView({ survey, onStart }: { survey: Survey; onStart(draft: Draft): void }) {
    const { t } = useLocale();
    const [typed, setTyped] = useState<string | null>(null);
    const changes = survey.commits.map(readChange);
    const version = typed ?? suggestVersion(survey.since, changes);
    const [newest] = survey.commits;

    if (newest === undefined) {
        return (
            <EmptyState icon="git-commit-vertical">{survey.since === null ? t('empty.noCommits') : t('empty.nothingNew', { since: survey.since })}</EmptyState>
        );
    }

    const start = () =>
        onStart({
            id: crypto.randomUUID(),
            version,
            since: survey.since,
            head: newest.hash,
            commits: survey.commits.length,
            notes: draftNotes(changes),
            beforePolish: null,
            commit: null,
            branch: null,
            report: null,
            diagram: null
        });

    return (
        <>
            <section aria-label={t('commits', { count: changes.length })}>
                <p className="slipway-hint">{t('commits', { count: changes.length })}</p>
                {countGroups(changes).map(({ group, count }) => (
                    <ListRow key={group} variant="flat">
                        <span className="slipway-grow">{t(`group.${group}`)}</span>
                        <Pill size="sm">{count}</Pill>
                    </ListRow>
                ))}
                {survey.truncated && <p className="slipway-hint">{t('truncated', { count: changes.length })}</p>}
                <p className="slipway-hint">{t('group.hint')}</p>
            </section>
            <Field label={t('version.label')} error={isVersion(version) ? undefined : t('version.invalid')}>
                <Input value={version} onChange={(event) => setTyped(event.target.value.trim())} />
            </Field>
            <Button variant="primary" disabled={!isVersion(version)} onClick={start}>
                {t('draft.start')}
            </Button>
        </>
    );
}
