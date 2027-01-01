import { useEffect, useState } from 'react';
import { transportFor, type Transport } from '@/transport';

/* What draws a black image white, for one made for a light page and shown on a dark one. */
export const INVERTED_IMAGE = { filter: 'brightness(0) invert(1)' };

/*
 * Whether the image under `key` is a black drawing, which would vanish on a dark page. The key is null
 * for an image that needs no judging; `read` asks the machine that serves the image.
 */
export function useBlackImage(endpointId: string, key: string | null, read: (transport: Transport) => Promise<{ black: boolean }> | null): boolean {
    const [blackImage, setBlackImage] = useState<string | null>(null);

    useEffect(() => {
        const transport = key === null ? null : transportFor(endpointId);

        if (!transport) {
            return;
        }

        let cancelled = false;

        void read(transport)?.then(({ black }) => {
            if (!cancelled) {
                setBlackImage(black ? key : null);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [endpointId, key, read]);

    return key !== null && blackImage === key;
}
