import { KID_HEIGHT, KID_SPACING } from './kids';
import type { PetLook } from './paint';
import { PET_HEIGHT, type PetMood } from './pet-state';
import { PetFigure } from './PetFigure';

/* The kids of a pet that stands in one place, in a row behind it. */
export function KidRow({
    id,
    look,
    moods,
    accent,
    beam
}: {
    /* The node of their pet; none for kids that are only a picture. */
    id?: string;

    look: PetLook;
    moods: readonly PetMood[];
    accent?: string;
    beam?: 'in' | 'out';
}) {
    return moods.map((mood, index) => (
        <div
            key={index}
            data-pet-kid={beam === 'out' ? undefined : id}
            data-pet-mood={mood}
            className="absolute"
            style={{ left: -(index + 1) * KID_SPACING, top: PET_HEIGHT - KID_HEIGHT }}
        >
            <PetFigure look={look} mood={mood} crowded={false} accent={accent} small beam={beam} />
        </div>
    ));
}
