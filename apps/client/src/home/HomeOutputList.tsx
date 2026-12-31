import { useArtifacts, wholeListOf } from '@/output/artifacts';
import { HeldOutput } from '@/output/HeldOutput';
import { OutputList } from '@/output/OutputPanel';
import { IncompleteSources } from '@/sidebar/IncompleteSources';
import { useMachineLists } from './machine-lists';

/* The Output of every connected machine, over all their projects. */
export function HomeOutputList() {
    const lists = useArtifacts((state) => state.lists);
    const { answering, ready, waiting, missing } = useMachineLists('artifact.list', (endpointId) => wholeListOf(lists, endpointId));

    // Nothing is saved only once every machine said so.
    const loading = waiting && ready.every(({ artifacts }) => artifacts.length === 0);

    return (
        <>
            <HeldOutput endpointIds={answering} />
            <OutputList
                projectId={null}
                status={loading ? 'loading' : 'ready'}
                machines={ready}
                notice={<IncompleteSources className="shrink-0 px-4 pt-3" sources={missing} />}
            />
        </>
    );
}
