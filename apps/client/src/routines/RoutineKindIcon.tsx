import { CliMark } from '@adecore/agents-react/providers';
import { Icon } from '@adecore/ui';
import type { Routine } from '@ruimte/contracts';
import { Rocket, SquareTerminal } from 'lucide-react';

/* What a routine runs, by its mark: the CLI of its agent, a command or a launch. */
export function RoutineKindIcon({ routine, size = 14 }: { routine: Routine; size?: number }) {
    if (routine.kind === 'agent') {
        return <CliMark kind={routine.provider} size={size} decorative />;
    }

    return <Icon icon={routine.kind === 'command' ? SquareTerminal : Rocket} size={size} className="shrink-0 text-text-muted" />;
}
