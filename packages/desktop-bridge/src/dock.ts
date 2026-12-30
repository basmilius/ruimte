/* The most projects the Dock menu lists. The page sends no more and the shell draws no more. */
export const DOCK_PROJECT_LIMIT = 10;

export interface DockProject {
    /* The page's `endpointKey`, which the shell carries without reading it. */
    readonly key: string;
    readonly label: string;
}

/* What Ruimte adds to the menu of its Dock icon, in the page's words. macOS lists the open windows itself. */
export interface DockMenu {
    readonly projects: readonly DockProject[];
    readonly newWindow: string;
}
