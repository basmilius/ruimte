import { useTranslation } from 'react-i18next';
import type { TreeAgentState } from './agent-tree';

/* How an agent stands, in the word a screen reader says for its mark. */
export function useStateWord(): (state: TreeAgentState) => string {
    const { t } = useTranslation(['canvas', 'common']);

    return (state) => (state === 'waiting' ? t('canvas:status.needs-you') : t(state === 'delegating' ? 'canvas:status.delegating' : `common:status.${state}`));
}
