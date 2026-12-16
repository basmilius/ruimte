import { afterEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { CHAT_HOST } from '@/chat/host';
import { useProjectList } from '@/state/project-list';
import { useSettings } from '@/state/settings';
import { mount, type Mounted } from '../../testing/dom';

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useProjectList.setState({ projects: [] });
});

describe('CHAT_HOST compiled hooks', () => {
    test('return stable object references across re-renders when inputs do not change', async () => {
        const endpointId = 'machine-a';
        const projectId = 'proj-1';
        const previousLight = useSettings.getState().codeThemeLight;

        useProjectList.setState({
            projects: [
                {
                    endpointId,
                    summary: {
                        projectId,
                        name: 'Alpha',
                        color: 'blue',
                        folder: '/tmp/alpha',
                        lastOpenedAt: 1,
                        available: true,
                        icon: { kind: 'lucide', value: 'folder' },
                        nameSource: 'chosen'
                    }
                }
            ]
        });

        const seenThemes: unknown[] = [];
        const seenWords: unknown[] = [];
        const seenLooks: unknown[] = [];

        function Probe({ tick }: { tick: number }) {
            const themes = CHAT_HOST.code!.useThemes!();
            const words = CHAT_HOST.useUnknownItemWords!();
            const look = CHAT_HOST.useProjectLook!(endpointId, projectId);

            seenThemes.push(themes);
            seenWords.push(words);
            seenLooks.push(look);

            return <div data-tick={tick} />;
        }

        try {
            page = mount();
            await page.render(<Probe tick={1} />);
            await page.render(<Probe tick={2} />);

            expect(seenThemes).toHaveLength(2);
            expect(seenThemes[1]).toBe(seenThemes[0]);
            expect(seenWords[1]).toBe(seenWords[0]);
            expect(seenLooks[1]).toBe(seenLooks[0]);
            expect(seenLooks[0]).not.toBeNull();

            // Changing a code theme setting produces a fresh object with the new theme.
            const nextLight = previousLight === 'github-light' ? 'one-light' : 'github-light';

            await act(async () => {
                useSettings.setState({ codeThemeLight: nextLight });
            });

            expect(seenThemes.at(-1)).not.toBe(seenThemes[0]);
            expect(seenThemes.at(-1)).toMatchObject({ light: nextLight });
        } finally {
            await page?.unmount();
            page = null;
            useSettings.setState({ codeThemeLight: previousLight });
        }
    });
});
