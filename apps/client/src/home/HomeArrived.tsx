import { useEffect } from 'react';
import { usePulsarAccount } from '@/pulsar/account';
import { announceArrival } from '@/splash/arrival';
import { useProjectList } from '@/state/project-list';
import { usePulsarMachines } from '@/state/pulsar-machines';
import { useConnections } from '@/transport/status';
import { useWindow } from '@/workspace/window';
import { useHomeMachine } from './home-machine';
import { homeStands } from './home-stands';
import { useWays } from './ways';

/* An address book that takes the call and stays silent fails only after minutes in a browser, and Home has its ways to start all along. */
const SILENCE_MS = 30_000;

/* Lets the splash screen make way for Home once that has something to show. */
export function HomeArrived(): null {
    const projects = useProjectList((state) => state.projects.length);
    const accountFailed = usePulsarAccount((state) => state.error !== null);
    const listFailed = usePulsarMachines((state) => state.error !== null);
    const bootFailed = useWindow((state) => state.bootFailure !== null);
    const connections = useConnections();
    const { machines } = useHomeMachine();
    const { before } = useWays();
    const stands = bootFailed || homeStands({ projects, before, accountFailed: accountFailed || listFailed, links: machines.map(({ id }) => connections[id]) });

    useEffect(() => {
        if (stands) {
            announceArrival();
            return;
        }

        const timer = setTimeout(announceArrival, SILENCE_MS);

        return () => clearTimeout(timer);
    }, [stands]);

    return null;
}
