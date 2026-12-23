import { useEvent, useLocale, useProject, useServer, type Result } from '@ruimte/extension/client';
import { Spinner } from '@ruimte/extension/ui';
import { Suspense, useEffect, useState } from 'react';
import type { Api } from '../server';
import type { Events, Overview, ProjectAt } from '../server/types';
import { isTestFile } from '../shared/test-files';
import { Message } from './Message';
import { follow } from './rail';
import { projectAt } from './runs';
import { Tests } from './Tests';
import './testbench.css';

/** Suspends in a place of its own, so the tree stays on screen while `server/` is asked again. */
function Asking({ project, onAnswer }: { project: ProjectAt; onAnswer: (answer: Result<Overview>) => void }) {
    const server = useServer<Api, Events>({ reloadOn: ['results.changed'] });
    const answer = server.overview.use(project);

    useEffect(() => onAnswer(answer), [answer, onAnswer]);

    useEvent('git.changed', ({ paths }) => {
        if (paths === null || paths.some(isTestFile)) {
            server.overview.reload(project);
        }
    });

    return null;
}

function Bench({ project }: { project: ProjectAt }) {
    const { t } = useLocale();
    const [answer, setAnswer] = useState<Result<Overview> | null>(null);
    const [attempt, setAttempt] = useState(0);
    const server = useServer<Api>();

    const again = () => {
        server.overview.reload(project);
        setAttempt(attempt + 1);
    };

    return (
        <>
            <Suspense fallback={null}>
                <Asking key={attempt} project={project} onAnswer={setAnswer} />
            </Suspense>
            {answer === null && (
                <div className="testbench-message">
                    <Spinner label={t('panel.loading')} />
                </div>
            )}
            {answer?.ok === false && <Message title={t('panel.failed')} body={t(answer.error.message)} action={{ title: t('panel.again'), run: again }} />}
            {answer?.ok && <Tests project={project} overview={answer.value} />}
        </>
    );
}

export default function Panel() {
    const { t } = useLocale();
    const project = projectAt(useProject());
    const id = project?.id;
    const folder = project?.folder;

    useEffect(() => {
        if (id !== undefined && folder !== undefined) {
            void follow({ id, folder });
        }
    }, [id, folder]);

    return (
        <div className="testbench-panel">
            {project === null ? <Message title={t('panel.noProject')} body={t('error.noFolder')} /> : <Bench key={project.id} project={project} />}
        </div>
    );
}
