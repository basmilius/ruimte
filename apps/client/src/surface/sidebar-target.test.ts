import { describe, expect, test } from 'bun:test';
import { sidebarNavigator, type SidebarTarget } from './sidebar-target';

function target(projectId: string, viewId: string): SidebarTarget {
    return { endpointId: 'machine', projectId, viewId };
}

describe('sidebar navigation', () => {
    test('only the last requested destination can reveal a view', async () => {
        const pending: ((result: string) => void)[] = [];
        const shown: SidebarTarget[] = [];
        const navigate = sidebarNavigator({
            open: () => new Promise((resolve) => pending.push(resolve)),
            current: () => ({ endpointId: 'machine', projectId: 'project' }),
            reveal: (value) => shown.push(value),
            handOver: () => undefined
        });
        const first = navigate(target('project', 'first'));
        const second = navigate(target('project', 'second'));
        pending[1]!('done');
        await second;
        pending[0]!('done');
        await first;
        expect(shown).toEqual([target('project', 'second')]);
    });

    test('failed, cancelled or replaced switches do not reveal anything', async () => {
        for (const result of ['failed', 'cancelled', 'replaced']) {
            let revealed = false;
            await sidebarNavigator({
                open: async () => result,
                current: () => ({ endpointId: 'machine', projectId: 'project' }),
                reveal: () => {
                    revealed = true;
                },
                handOver: () => {
                    revealed = true;
                }
            })(target('project', 'view'));
            expect(revealed).toBe(false);
        }
    });

    test('a target whose project another window has is handed over and never revealed here', async () => {
        for (const current of [
            { endpointId: 'other', projectId: 'project' },
            { endpointId: 'machine', projectId: 'other' }
        ]) {
            const shown: SidebarTarget[] = [];
            const handed: SidebarTarget[] = [];
            await sidebarNavigator({
                open: async () => 'done',
                current: () => current,
                reveal: (value) => shown.push(value),
                handOver: (value) => handed.push(value)
            })(target('project', 'view'));
            expect(shown).toEqual([]);
            expect(handed).toEqual([target('project', 'view')]);
        }
    });
});
