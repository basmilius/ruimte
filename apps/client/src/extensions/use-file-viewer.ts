import { fileInfoOf } from '@/extensions/file-info';
import { useContributions } from '@/state/extension-registry';

/* The viewer an extension has for this kind of file. */
export function useFileViewer(path: string) {
    const { extension } = fileInfoOf(path);

    return useContributions((state) => state.fileViewers.find((each) => each.extensions.includes(extension)));
}
