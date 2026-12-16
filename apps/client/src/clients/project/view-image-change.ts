import { viewIconOf, viewImageOf, type ProjectIconChoice, type ProjectSetViewImageResult, type ProjectView, type ViewImage } from '@ruimte/contracts';

/*
 * What a change of a view's image really replaced. A machine says so, since a request it took again after another
 * client wrote replaced that client's image and not the one this screen showed; one from before that says nothing.
 */
export function replacedBy(result: ProjectSetViewImageResult, shown: ProjectView): { image: ViewImage | null; icon: ProjectIconChoice | null } {
    return result.previous ?? { image: viewImageOf(shown), icon: viewIconOf(shown) };
}
