import type { ViewImage } from '@ruimte/contracts';
import type { MachineResource } from '@/transport/machine-url';

/* The variant for the theme on screen: the dark one where the view has it, the light one everywhere else. */
export function viewImageResource(
    image: ViewImage,
    target: { projectId: string; viewId: string },
    theme: 'light' | 'dark'
): Extract<MachineResource, { kind: 'viewIcon' }> {
    const variant = theme === 'dark' && image.dark ? image.dark : image.light;
    return { kind: 'viewIcon', ...target, theme: variant === image.light ? 'light' : 'dark', version: variant.digest };
}
