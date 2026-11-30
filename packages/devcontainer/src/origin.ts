import type { Step } from './spawn.ts';

/*
 * Where Ruimte for Linux comes from: the step that gets it onto this computer, and the folder that holds `ruimte` after
 * it, which the container gets read only. The machine that runs the start says both (`machine.linuxRuntime`).
 */
export interface MachineOrigin {
    step: Step;
    folder: string;
}
