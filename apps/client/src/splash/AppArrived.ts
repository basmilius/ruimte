import { useEffect } from 'react';
import { announceArrival } from '@/splash/arrival';

/* Goes beside the page a window starts with, inside the same boundary, so the splash screen makes way once that page is drawn. */
export function AppArrived(): null {
    useEffect(announceArrival, []);

    return null;
}
