import { extensionViewInfo, isDividerView, isHiddenView, isProjectIconName, MAX_PROJECT_VIEWS, type ProjectView } from '@ruimte/contracts';
import i18next from 'i18next';
import { askHost } from '@/extensions/host/host-dialog-state';
import { callMachineSaved, performed, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { assertScope, callScope, currentProjectId } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { focusView } from '@/extensions/view-focus';
import { useDocument } from '@/state/document';
import type * as PublicClient from '../../../../../../packages/extension/client';

type ViewRef = PublicClient.ViewRef;

function viewNamed(view: ViewRef): ProjectView {
    currentProjectId();

    const found = useDocument.getState().views.find((each) => each.id === view.id);

    if (found === undefined) {
        throw new Refused('not-found', `No view ${view.id} in this project`);
    }

    return found;
}

/* The views this window makes itself, where a person sees them come; null for one the machine checks and writes. */
function madeHere(view: PublicClient.NewView): string | null {
    const document = useDocument.getState();

    switch (view.kind) {
        case 'canvas':
            return document.addCanvasView(view.name);
        case 'drawing':
            return document.addDrawingView(view.name);
        case 'diagram':
            return document.addDiagramView(view.name);
        case 'subheader':
            return document.addSubheaderView(view.name);
        case 'separator':
            return document.addSeparatorView();
        default:
            return null;
    }
}

export function viewsCalls({ id }: ProjectCallHost): WindowCalls<'views'> {
    return {
        // From this window rather than the machine, which has a change only once the window saved it.
        'views.list': () => {
            currentProjectId();

            return useDocument
                .getState()
                .views.filter((view) => !isHiddenView(view))
                .map(extensionViewInfo);
        },
        'views.create': (view) => {
            currentProjectId();

            if (useDocument.getState().views.length >= MAX_PROJECT_VIEWS) {
                throw new Refused('limit', `A project holds at most ${MAX_PROJECT_VIEWS} views`);
            }

            const made = madeHere(view);

            return made === null ? (callMachineSaved(id, 'views.create', [view]) as Promise<ViewRef>) : { id: made };
        },
        'views.rename': (view, name) => {
            viewNamed(view);
            useDocument.getState().renameView(view.id, name);
        },
        /*
         * The machine makes it: a copy this window saved itself would count as a person setting the commands of the terminals
         * in it, which approves them.
         */
        'views.duplicate': (view) => {
            viewNamed(view);

            return callMachineSaved(id, 'views.duplicate', [view]) as Promise<ViewRef>;
        },
        'views.setIcon': (view, icon) => {
            if (isDividerView(viewNamed(view))) {
                throw new Refused('refused', `${view.id} divides the sidebar and has no room for an icon`);
            }

            if (icon !== null && !isProjectIconName(icon)) {
                throw new Refused('refused', `${icon} is no icon a person picks from`);
            }

            useDocument.getState().setViewIcon(view.id, icon === null ? null : { kind: 'lucide', value: icon });
        }
    };
}

/* What of the views only a window has: what it shows, which needs no permission, and a person who confirms. */
export function viewAreas({ name, settle, whileLive, assertLive }: ProjectCallHost): Pick<typeof PublicClient.views, 'remove' | 'open' | 'focus'> {
    return {
        remove: (view) =>
            settle('views.remove', async () => {
                const scope = callScope();
                // Taken before the question: the view the person reads about is the one that goes.
                const held = { id: view.id };
                const { kind, name: viewName } = extensionViewInfo(viewNamed(held));
                const words = { view: viewName, extension: name };
                const asked = await askHost({
                    title: i18next.t(words.view === '' ? 'shell:extensions.removeView.divider' : 'shell:extensions.removeView.title', words),
                    body: i18next.t('shell:extensions.removeView.body', words),
                    confirm: i18next.t('common:action.remove'),
                    danger: true
                });

                // A person who said yes to a load that went meanwhile, or in another project, removes nothing for it.
                assertLive();
                assertScope(scope);

                if (asked === null) {
                    return false;
                }

                const now = extensionViewInfo(viewNamed(held));

                if (now.kind !== kind || now.name !== viewName) {
                    throw new Refused('conflict', `The view ${held.id} changed while the person was asked`);
                }

                // As the person, who then has the moment to take it back they always have.
                await performed('view.delete', { viewId: held.id });

                return true;
            }),
        open: whileLive((view) => useDocument.getState().setActiveView(view.id)),
        focus: whileLive((view) => focusView(view.id))
    };
}
