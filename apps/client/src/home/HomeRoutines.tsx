import { ErrorBoundary } from '@adecore/ui';
import { ROUTINE_DIALOGS } from '@/routines/dialogs';
import { failed } from '@/surface/surface-failure';
import { HomeChatHost } from './HomeChatHost';

/* The week of the machine that keeps Home and the form of a routine. The host is for the chat of a run. */
export function HomeRoutines({ endpointId }: { endpointId: string }) {
    return (
        <HomeChatHost endpointId={endpointId}>
            {ROUTINE_DIALOGS.map(({ id, component: Component }) => (
                <ErrorBoundary key={id} label={failed('routines')} compact>
                    <Component />
                </ErrorBoundary>
            ))}
        </HomeChatHost>
    );
}
