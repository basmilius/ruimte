import type { ComponentType, ReactNode } from 'react';
import { BrowserSplash } from '@/browser/BrowserSplash';
import { launchParts } from '@/browser/launch-parts';

export function PageStart(props: { id: string; className?: string }) {
    const Splash: ComponentType<{ id: string; className?: string }> = launchParts()?.Splash ?? BrowserSplash;

    return <Splash {...props} />;
}

/* What stands over a page that found no server at `address`; `otherwise` draws it where no launch explains it. */
export function PageWithoutServer({
    address,
    actions,
    otherwise
}: {
    address: string | null;
    actions: ReactNode;
    otherwise: (output: ReactNode) => ReactNode;
}) {
    const Plate = launchParts()?.Plate;

    return Plate === undefined || address === null ? otherwise(null) : <Plate address={address} actions={actions} otherwise={otherwise} />;
}
