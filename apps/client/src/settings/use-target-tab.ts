import { useSettingsTarget } from '@adecore/ui/settings';
import { useState } from 'react';

/* The tab a pane shows, which a search result moves to the tab that holds its row. */
export function useTargetTab<Tab extends string>(tabOfTarget: (target: string | null) => Tab | null, fallback: Tab): readonly [Tab, (tab: Tab) => void] {
    const { target } = useSettingsTarget();
    const [tab, setTab] = useState<Tab>(() => tabOfTarget(target) ?? fallback);
    const [seenTarget, setSeenTarget] = useState(target);

    // Adjusted while rendering so the row exists in the frame it is lit.
    if (target !== seenTarget) {
        setSeenTarget(target);
        const next = tabOfTarget(target);

        if (next !== null) {
            setTab(next);
        }
    }

    return [tab, setTab];
}
