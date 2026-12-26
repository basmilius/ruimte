import type { Referable } from '@adecore/agents-react/chat';
import { messageOf } from '@adecore/ui';
import { useEffect, useState } from 'react';
import { useContributions, type ReferenceContribution as Reference } from '@/state/extension-registry';
import { fireAndForget } from '@/transport-api/transport';

/*
 * Things from outside the project for `#`, asked for once per chat box, each reference's as soon as it answers. They
 * come down to text in the prompt.
 */
export function useExtensionReferables(): readonly Referable[] {
    const references = useContributions((state) => state.references);
    const [found, setFound] = useState<ReadonlyMap<Reference, readonly Referable[]>>(new Map());

    useEffect(() => {
        let current = true;
        const list = async (reference: Reference): Promise<void> => {
            const items = (await reference.list()).map((item): Referable => ({
                id: `${reference.id}/${item.id}`,
                name: item.name,
                kind: 'note',
                group: 'views',
                read: () => reference.read(item)
            }));

            if (current) {
                setFound((before) => new Map(before).set(reference, items));
            }
        };

        for (const reference of references) {
            void fireAndForget(
                'references',
                list(reference).catch((e: unknown) => {
                    reference.onFailure?.(messageOf(e));

                    throw e;
                })
            );
        }

        return () => {
            current = false;
        };
    }, [references]);

    return references.flatMap((reference) => found.get(reference) ?? []);
}
