import { Button } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { useMachineInSentence } from '@/state/server';
import { useUi } from '@/state/ui';
import type { AgentStanding } from './agent-standing';
import { Line } from './AnswerPanel';
import { useHomeMachine, type HomeMachine } from './home-machine';
import { HomeBoxMachine } from './HomeBoxMachine';
import { useKeptHome } from './pages';

interface AgentSetupLineProps {
    machine: HomeMachine;
    standing: Exclude<AgentStanding, 'ready'>;
    /* It stands in for the prompt box, whose menu is the way to another machine and to the pages of other devices. */
    alone: boolean;
}

/* What the machine of Home still needs before it can answer, with the way there. */
export function AgentSetupLine({ machine, standing, alone }: AgentSetupLineProps) {
    const { t } = useTranslation('home');
    const { machines } = useHomeMachine();
    const state = useKeptHome(machine.id);
    const name = useMachineInSentence(machine.id, machine.name);
    const missing = standing === 'missing';
    // A menu with nothing in it to choose is no way anywhere.
    const offersMenu = machines.length > 1 || state?.devices.some((device) => device.id !== state.deviceId) === true;

    return (
        <Line role="status" className="py-2">
            <span className="min-w-0 grow text-text">{t(missing ? 'setup.missing' : 'setup.signedOut', { machine: name })}</span>
            {alone && offersMenu && <HomeBoxMachine />}
            <Button variant="primary" onClick={() => useUi.getState().setSettings({ open: true, section: 'providers' })}>
                {t(missing ? 'setup.install' : 'setup.logIn')}
            </Button>
        </Line>
    );
}
