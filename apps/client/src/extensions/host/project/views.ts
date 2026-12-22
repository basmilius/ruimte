import type { ProjectCallHost, WindowCalls } from '@/extensions/host/project/calls';
import { currentProjectId } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { focusView } from '@/extensions/view-focus';
import { useDocument } from '@/state/document';
import type * as PublicClient from '../../../../../../packages/extension/client';

export function viewsCalls(): WindowCalls<'views'> {
    return {
        'views.createCanvas': (name) => {
            currentProjectId();

            return { id: useDocument.getState().addCanvasView(name) };
        },
        'views.rename': (view, name) => {
            currentProjectId();

            if (!useDocument.getState().views.some((each) => each.id === view.id)) {
                throw new Refused('not-found', `No view ${view.id} in this project`);
            }

            useDocument.getState().renameView(view.id, name);
        }
    };
}

/* What this window shows of the views, which needs no permission. */
export function viewAreas({ whileLive }: ProjectCallHost): Pick<typeof PublicClient.views, 'open' | 'focus'> {
    return {
        open: whileLive((view) => useDocument.getState().setActiveView(view.id)),
        focus: whileLive((view) => focusView(view.id))
    };
}
