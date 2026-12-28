import { DEFAULT_PROJECT_COLOR, type ComputerControlAction, type ComputerSessionMode, type ComputerUseStatus } from '@ruimte/contracts';
import i18next from 'i18next';
import { useComputer } from '@/computer/computer';
import { accentContrast, THEME_SURFACE } from '@/state/accent-contrast';
import { isHexColor } from '@/state/palette';

/* The items of the menu bar item; moving the window is the card's, which shows it. */
export type IndicatorAction = Extract<ComputerControlAction, 'pause' | 'resume' | 'stop'>;

interface IndicatorLook {
    // The color of the project while the agent acts, muted while the person holds it.
    tone: 'project' | 'muted';
    label: string;
    // What a click offers: the items of the menu bar item on the Mac.
    actions: readonly IndicatorAction[];
}

/* How the session of this node's agent stands; null while it operates no app. A machine without `sessions` lets one agent at a time. */
export function nodeSessionMode(status: ComputerUseStatus | undefined, nodeId: string): ComputerSessionMode | null {
    const sessions = status?.sessions ?? (status?.session ? [status.session] : []);
    return sessions.find((session) => session.nodeId === nodeId)?.mode ?? null;
}

export function useNodeComputerSession(endpointId: string, nodeId: string): ComputerSessionMode | null {
    return useComputer((s) => nodeSessionMode(s.statuses[endpointId], nodeId));
}

/* The project's color as a sign on either theme, which is the color the agent's cursor wears on the Mac. */
export function cursorColor(projectColor: string | null): string {
    const color = projectColor !== null && isHexColor(projectColor) ? projectColor : DEFAULT_PROJECT_COLOR;
    return `light-dark(${accentContrast(color, THEME_SURFACE.light, 'light').onSurface}, ${accentContrast(color, THEME_SURFACE.dark, 'dark').onSurface})`;
}

/* `machine` is the label the rest of the client gives the machine the agent operates. */
export function indicatorLook(mode: ComputerSessionMode, machine: string): IndicatorLook {
    return {
        tone: mode === 'running' ? 'project' : 'muted',
        label: i18next.t(`computer:indicator.${mode}`, { machine }),
        actions: mode === 'running' ? ['pause', 'stop'] : ['resume', 'stop']
    };
}
