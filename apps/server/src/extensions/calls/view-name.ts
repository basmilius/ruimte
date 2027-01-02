import { basename } from 'node:path';
import type { NewView } from '../../../../../packages/extension/project';

// As long as a view may be called; an address can be longer than that.
const NAME_LIMIT = 120;

/* What a view is called that the extension gave no name, as the title of a node made of the same thing. */
export function newViewName(view: NewView): string {
    switch (view.kind) {
        case 'separator':
            return 'Separator';
        case 'file':
            return (view.name ?? basename(view.path)).slice(0, NAME_LIMIT);
        case 'browser':
            return (view.name ?? view.url).slice(0, NAME_LIMIT);
        case 'database':
            return (view.name ?? view.table).slice(0, NAME_LIMIT);
        default:
            return view.name;
    }
}
