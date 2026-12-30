import { create } from 'zustand';
import { setWorkspaceEndpointId } from '@/state/current-endpoint';
import type { Workspace } from '@/workspace/connections';

/*
 * What a window shows: the start screen, or one workspace with a project in it. There is no third
 * state, so nothing inside a workspace has to ask whether a project is open.
 */
export type WindowContent = { kind: 'start' } | { kind: 'workspace'; workspace: Workspace };

/* The project the cold start could not open, which the start screen puts on top with the reason. */
export interface BootFailure {
    endpointId: string;
    projectId: string;
    reason: string;
}

interface WindowState {
    content: WindowContent;
    /* The cold start is still trying the last project, so the start screen waits rather than flashing. */
    booting: boolean;
    bootFailure: BootFailure | null;
    /* The project a window back from the last session waits to open until it has the focus. */
    dormant: { endpointId: string; projectId: string } | null;
    /*
     * A person starts nothing in the project on screen: an exit has the window, or the project was let go of and is only still
     * drawn. A change that was under way still lands, and the project client keeps it. It ends with the next content, or with
     * an exit that kept the project.
     */
    frozen: boolean;
    show(content: WindowContent): void;
    setBooting(booting: boolean): void;
    setBootFailure(failure: BootFailure | null): void;
    setDormant(dormant: { endpointId: string; projectId: string } | null): void;
}

const START: WindowContent = { kind: 'start' };

export const useWindow = create<WindowState>((set) => ({
    content: START,
    booting: true,
    bootFailure: null,
    dormant: null,
    frozen: false,
    show(content) {
        // A project that opens is past whatever the cold start could not do.
        set(content.kind === 'workspace' ? { content, frozen: false, bootFailure: null } : { content, frozen: false });
    },
    setBooting(booting) {
        set({ booting });
    },
    setBootFailure(bootFailure) {
        set({ bootFailure });
    },
    setDormant(dormant) {
        set({ dormant });
    }
}));

export function workspaceOf(content: WindowContent): Workspace | null {
    return content.kind === 'workspace' ? content.workspace : null;
}

/*
 * The machine of the workspace this window shows, null on Home. The actions of a person and the workspace's
 * dialogs work there, whatever machine the code on screen is about.
 */
export function useWorkspaceEndpointId(): string | null {
    return useWindow((state) => workspaceOf(state.content)?.connection?.endpointId ?? null);
}

/* The workspace on screen, for code outside React. */
export function windowWorkspace(): Workspace | null {
    return workspaceOf(useWindow.getState().content);
}

useWindow.subscribe((state) => {
    setWorkspaceEndpointId(workspaceOf(state.content)?.connection?.endpointId ?? null);
});
