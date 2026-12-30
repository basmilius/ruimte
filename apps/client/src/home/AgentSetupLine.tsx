import { Button } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { machineInSentence } from '@/state/endpoints';
import { useUi } from '@/state/ui';
import type { AgentStanding } from './agent-standing';
import { Line } from './AnswerPanel';
import { useHomeMachine, type HomeMachine } from './home-machine';
import { HomeBoxMachine } from './HomeBoxMachine';

interface AgentSetupLineProps {
    machine: HomeMachine;
    standing: Exclude<AgentStanding, 'ready'>;
    /* It stands in for the prompt box, whose menu is the way to another machine where there is one. */
    alone: boolean;
}

/* What the machine of Home still needs before it can answer, with the way there. */
export function AgentSetupLine({ machine, standing, alone }: AgentSetupLineProps) {
    const { t } = useTranslation('home');
    const { machines } = useHomeMachine();
    const missing = standing === 'missing';

    return (
        <Line role="status" className="py-2">
            <span className="min-w-0 grow text-text">
                {t(missing ? 'setup.missing' : 'setup.signedOut', { machine: machineInSentence(machine.id, machine.name) })}
            </span>
            {alone && machines.length > 1 && <HomeBoxMachine />}
            <Button variant="primary" onClick={() => useUi.getState().setSettings({ open: true, section: 'providers' })}>
                {t(missing ? 'setup.install' : 'setup.logIn')}
            </Button>
        </Line>
    );
}
