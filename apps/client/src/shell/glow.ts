import type { CSSProperties } from 'react';
import { useSettings } from '@/state/settings';

interface Glow {
    glow: string | null;
    glowStrength: number;
    style: CSSProperties;
}

/* The light behind the title bar of a project and of Home, in `color` and as strong as a person set it. Null in place of a color is no light. */
export function useGlow(color: string | null): Glow {
    const setting = useSettings((state) => state.projectGlow);
    const glow = setting === 'off' ? null : color;
    const glowStrength = setting === 'subtle' ? 0.25 : 0.5;

    return {
        glow,
        glowStrength,
        // The well under the grain follows its strength (`workspace-grain.css`), and the core sets it on the glow alone.
        style: { '--workspace-glow-strength': glow === null ? 0 : glowStrength } as CSSProperties
    };
}
