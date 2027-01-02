import { useEffect, useState } from 'react';

/* The turn a picture in the settings is in, a new one every `every` milliseconds while it shows; with reduced motion it holds the first. */
export function useTurn(still: boolean, every: number): number {
    const [turn, setTurn] = useState(0);

    useEffect(() => {
        if (still) {
            return;
        }

        const timer = setInterval(() => setTurn((current) => current + 1), every);

        return () => clearInterval(timer);
    }, [still, every]);

    return still ? 0 : turn;
}
