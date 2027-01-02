import { useTranslation } from 'react-i18next';
import { AgentSubmenu } from '@/agents/AgentMenus';
import type { Point } from '@/canvas-model/math';
import { addDesignNode, useDesignOffered } from '@/design/design-create';
import { useCanvasStore } from '@/state/canvas';
import { NODE_KIND_ICONS } from '@/surface/canvas/node-icons';

export function DesignAddItem({ at }: { at: () => Point }) {
    const { t } = useTranslation('canvas');
    const offered = useDesignOffered();
    const canvasStore = useCanvasStore();
    if (!offered) {
        return null;
    }
    return (
        <AgentSubmenu
            target="chat"
            label={t('canvasMenu.design')}
            icon={NODE_KIND_ICONS.design}
            onPick={(_target, provider, account) => void addDesignNode(canvasStore, provider, at(), account === undefined ? {} : { account })}
        />
    );
}
