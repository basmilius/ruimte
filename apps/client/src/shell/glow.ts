import { useSettings } from '@/state/settings';

/* The light behind the title bar of a project and of Home, in `color` and as strong as a person set it. Null in place of a color is no light. */
export function useGlow(color: string | null): { glow: string | null; glowStrength: number } {
    const setting = useSettings((state) => state.projectGlow);

    return { glow: setting === 'off' ? null : color, glowStrength: setting === 'subtle' ? 0.25 : 0.5 };
}
