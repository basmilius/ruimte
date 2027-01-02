import { useMachineComposer } from '@/extensions/machine-composer';
import { titleHere } from '@/i18n/title-here';

/*
 * The commands of extensions after `/`, as the `server/` of the machine's extensions offer them. Apart from
 * `chat-seams.tsx`, which the start screen loads: only a workspace has a composer, and asking the machine belongs to it.
 */
export function useExpandingCommands() {
    const machine = useMachineComposer();
    const taken = new Set<string>();

    return (
        machine.commands
            // One name between two extensions: the composer runs a command by its name, so the first keeps it.
            .filter((command) => !taken.has(command.name) && taken.add(command.name) !== undefined)
            .map((command) => ({
                name: command.name,
                hint: titleHere({ title: command.description, titles: command.descriptions }),
                expand: (args: string) => machine.expand(command, args)
            }))
    );
}
