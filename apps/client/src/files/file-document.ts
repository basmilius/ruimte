import { lazyNamed } from '@adecore/ui';
import { provideFileDocument } from '@/extensions/host/print-job';

/* An extension renders a file as its node draws it, and the drawing comes only once one asks. */
export function provideExtensionFileDocument(): void {
    provideFileDocument(lazyNamed(() => import('@/files/FileDocument'), 'FileDocument'));
}
