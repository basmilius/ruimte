import { isDesktop } from '@/desktop/bridge';
import { useEndpoints } from '@/state/endpoints';

/* Whether an HTML file is shown by a webview that loads it from the disk, for which nobody has to read its text. */
export function useNativeHtmlPreview(): boolean {
    const onThisMachine = useEndpoints((state) => state.endpoints.find((endpoint) => endpoint.id === state.activeId)?.reachability === 'loopback');

    return isDesktop() && onThisMachine;
}
