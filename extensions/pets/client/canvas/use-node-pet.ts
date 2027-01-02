import { useAgent, useNode, useSubagents } from '@ruimte/extension/client';
import { usePrefersStill } from '../figure-support';
import { petKidMoods } from '../kids';
import { usePetSettings } from '../pet-settings';
import { petOf } from '../pet-state';
import { useTeleport } from '../teleport';
import { usePetLook } from '../use-pet-look';
import { sameStanding, type Standing } from './placement';

/* A node's pet as the canvas draws it: where it stands, how it beams in or out, its look and the kids of its sub-agents. */
export function useNodePet(id: string, ownPets: ReadonlySet<string>, present: boolean) {
    const info = useNode({ id });
    const node = info.kind === 'unknown' ? undefined : info;
    const agent = useAgent({ id });
    const subagents = useSubagents({ id });
    const withKids = usePetSettings((s) => s.petsSubagents);
    const kids = withKids ? petKidMoods(subagents, ownPets) : [];
    const still = usePrefersStill();
    const live = !present || node === undefined ? null : petOf(agent);
    const standing: Standing | null = live === null || node === undefined ? null : { node, pet: live };
    const { shown, beam } = useTeleport(standing, sameStanding, still);
    const pet = shown?.pet ?? null;
    const look = usePetLook(pet?.agent, id);

    return { kids, shown, beam, pet, look };
}
