import { useFileInfo } from '@/extensions/file-info';
import { useContributions } from '@/state/extension-registry';

export function useFileViewer(path: string) {
    const { extension } = useFileInfo(path);

    return useContributions((state) => state.fileViewers.find((each) => each.extensions.includes(extension)));
}
