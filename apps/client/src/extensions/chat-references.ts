import type { Referable } from '@adecore/agents-react/chat';
import { useMachineComposer } from '@/extensions/machine-composer';

/* Things from outside the project for `#`, as the `server/` of the machine's extensions offer them. They come down to text in the prompt. */
export function useExtensionReferables(): readonly Referable[] {
    const machine = useMachineComposer();

    return machine.references.map((reference): Referable => ({
        id: `${reference.extension}/${reference.reference}/${reference.id}`,
        name: reference.name,
        kind: 'note',
        group: 'views',
        read: () => machine.read(reference)
    }));
}
