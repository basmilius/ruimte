import { localTimeZone } from '@adecore/ui/format';
import { RoutinesPanelBody } from '@/routines/RoutinesPanel';
import { IncompleteSources } from '@/sidebar/IncompleteSources';
import { useHomeRoutines } from './home-routines';
import { RunChatHost } from './HomeChatHost';

/* The routines of every connected machine, on the clock of the device they are looked at on. The host is for the chat of a run. */
export function HomeRoutinesPanel() {
    const { ready, waiting, missing } = useHomeRoutines();
    const loading = waiting && ready.every(({ result }) => result.routines.length === 0);

    return (
        <RunChatHost>
            <RoutinesPanelBody
                status={loading ? 'loading' : 'ready'}
                machines={ready}
                timeZone={localTimeZone() ?? 'UTC'}
                projectId={null}
                notice={<IncompleteSources className="shrink-0 px-4 pt-3" sources={missing} />}
            />
        </RunChatHost>
    );
}
