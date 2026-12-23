import { useEvent, useLocale, useProject, useServer } from '@ruimte/extension/client';
import { Button, EmptyState } from '@ruimte/extension/ui';
import type { Api } from '../server';
import type { Events } from '../server/types';
import { isTestFile } from '../shared/test-files';
import { Tests } from './Tests';
import './testbench.css';

function Bench() {
    const { t } = useLocale();
    const server = useServer<Api, Events>({ reloadOn: ['results.changed'] });
    const answer = server.overview.use();

    useEvent('git.changed', ({ paths }) => {
        if (paths === null || paths.some(isTestFile)) {
            void server.overview.reload();
        }
    });

    if (!answer.ok) {
        return (
            <EmptyState
                icon="circle-alert"
                title={t('panel.failed')}
                action={
                    <Button size="sm" variant="secondary" onClick={() => void server.overview.reload()}>
                        {t('panel.again')}
                    </Button>
                }
            >
                {answer.error.message}
            </EmptyState>
        );
    }

    return <Tests overview={answer.value} />;
}

export default function Panel() {
    const { t } = useLocale();
    const { id, folder } = useProject();

    return (
        <div className="testbench-panel">
            {folder === null ? (
                <EmptyState icon="folder" title={t('panel.noProject')}>
                    {t('error.noFolder')}
                </EmptyState>
            ) : (
                <Bench key={id} />
            )}
        </div>
    );
}
