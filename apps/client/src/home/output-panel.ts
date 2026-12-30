import { create } from 'zustand';

interface HomeOutput {
    open: boolean;
    width: number;
}

/* Output on Home, apart from the panel of a project, which that project remembers for itself. */
export const useHomeOutput = create<HomeOutput>(() => ({ open: false, width: 360 }));

export function toggleHomeOutput(): void {
    useHomeOutput.setState(({ open }) => ({ open: !open }));
}
