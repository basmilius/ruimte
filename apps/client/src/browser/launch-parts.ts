import type { ComponentType, ReactNode } from 'react';

/* What the launches draw in a browser node. They reach this folder and not the other way around, so `wiring` hands these in. */
export interface LaunchParts {
    /* The start page of a node without an address. */
    Splash: ComponentType<{ id: string; className?: string }>;
    /* The launch a page waits for, else `otherwise`, with the button to its output when it does run. */
    Plate: ComponentType<{ address: string; actions: ReactNode; otherwise: (output: ReactNode) => ReactNode }>;
}

let parts: LaunchParts | null = null;

export function provideLaunchParts(given: LaunchParts): void {
    parts = given;
}

export function launchParts(): LaunchParts | null {
    return parts;
}
