import type { ProjectDocument, ProjectIconChoice, ProjectSummary } from '@ruimte/contracts';
import { createStore, type StoreApi } from 'zustand';
import { savedFileSetters } from '@/state/editors';
import { endpointKey } from '@/state/keys';
import { storeHook } from '@/state/workspace-stores';

export interface ProjectState {
    /* Null only while the window shows the start screen. The store outlives every workspace, so the watchers holding it never have to be told about a new one. */
    current: ProjectSummary | null;
    /* Which daemon the open project came from; during an open it is not yet the active one. */
    currentEndpointId: string | null;
    /* The rev the canvas on screen came from; every save names it. */
    rev: number;
    /* The icon the file names, kept apart from the summary's so a save cannot drop it. */
    chosenIcon: ProjectIconChoice | null;
    /* Edits since the last save reached the daemon. */
    dirty: boolean;
    /* What the file holds now, when it changed on disk while there were unsaved edits. */
    conflict: ProjectDocument | null;
    /* Why the last save or open failed, for the banner. */
    error: string | null;
    /* A project is being opened; the canvas under it is the old one until the document arrives. */
    switching: boolean;
    setCurrent(current: ProjectSummary | null, rev: number, endpointId: string | null): void;
    setRev(rev: number): void;
    setChosenIcon(chosenIcon: ProjectIconChoice | null): void;
    /* What the daemon says the current project looks like now, without touching the save state. */
    setSummary(summary: ProjectSummary): void;
    setDirty(dirty: boolean): void;
    setConflict(conflict: ProjectDocument | null): void;
    setError(error: string | null): void;
    setSwitching(switching: boolean): void;
}

/*
 * Which project the window has on the canvas and how its file and the screen relate. The app makes
 * one; a test makes its own, since two project clients sharing a store would answer for each other's saves.
 */
export function createProjectStore(): StoreApi<ProjectState> {
    return createStore<ProjectState>((set) => ({
        current: null,
        currentEndpointId: null,
        rev: 0,
        chosenIcon: null,
        dirty: false,
        conflict: null,
        error: null,
        switching: false,
        setCurrent(current, rev, endpointId) {
            set({ current, currentEndpointId: current ? endpointId : null, rev, dirty: false, conflict: null, error: null });
        },
        ...savedFileSetters<ProjectDocument>(set),
        setChosenIcon(chosenIcon) {
            set({ chosenIcon });
        },
        setSummary(summary) {
            set({ current: summary });
        },
        setSwitching(switching) {
            set({ switching });
        }
    }));
}

export const defaultProjectStore = createProjectStore();

export const useProject = storeHook(defaultProjectStore);

/* A person's yes to leaving the project on screen. It is asked again right where the edits go, since it covers only what they were asked about. */
export interface LeaveAnswer {
    /* Whether the edits of the open conflict may go: only in the project and for the conflict they were asked about. */
    dropsConflict(): boolean;

    /* The copy of those edits stays in the storage, for a deletion that may still fail. */
    keepsCopy?: boolean;
}

export const DROPS_NOTHING: LeaveAnswer = { dropsConflict: () => false };

function projectKeyOf({ current, currentEndpointId }: Pick<ProjectState, 'current' | 'currentEndpointId'>): string | null {
    return current === null || currentEndpointId === null ? null : endpointKey(currentEndpointId, current.projectId);
}

/* The project on screen as `endpointKey(endpointId, projectId)`; null on the start screen. */
export function currentProjectKey(): string | null {
    return projectKeyOf(useProject.getState());
}

export function useCurrentProjectKey(): string | null {
    return useProject(projectKeyOf);
}

/* The machine's Chats project, whose folder is the daemon's and is never shown. */
export function isScratchProject(current: ProjectSummary | null): boolean {
    return current?.scratch === true;
}

/* The folder of the open project as a person may see and use it: none for the Chats project. */
export function shownFolderOf(current: ProjectSummary | null): string | null {
    return current === null || isScratchProject(current) ? null : current.folder;
}
