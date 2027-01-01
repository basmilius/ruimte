import type { ProjectSearchHit } from '@ruimte/contracts';
import { openChatHit } from '@/palette/palette-chats';
import { focusChat, planViewKey, revealPlanStep } from '@/plan/plan-actions';
import { openPlanFromPill } from '@/plan/plan-panel-watch';
import { findPlan } from '@/plan/plans';
import { useFiles } from '@/state/files';
import { hiddenAgents } from '@/state/hidden-agents';
import { openArtifact } from '@/state/open-artifact';
import { useSettings } from '@/state/settings';
import { foundTextDialog } from '@/surface/found-text';

/* Opens what a hit was found in, each where the rest of the app shows it. */
export function openProjectHit(endpointId: string, hit: ProjectSearchHit): void {
    switch (hit.type) {
        case 'message':
            openChatHit(endpointId, hit);

            return;
        case 'result':
            foundTextDialog.set({ kind: 'result', endpointId, taskId: hit.taskId });

            return;
        case 'plan':
            openPlan(endpointId, hit);

            return;
        case 'artifact':
            openArtifact(hit.artifactId, hit.title);

            return;
        case 'commit':
            useFiles
                .getState()
                .open(hit.cwd, useSettings.getState().filesTabLimit, { kind: 'diff', cwd: hit.cwd, scope: 'commit', staged: false, commit: hit.hash });
    }
}

function openPlan(endpointId: string, { chatId, planId, stepId }: Extract<ProjectSearchHit, { type: 'plan' }>): void {
    // The plan panel stands beside a chat on screen and closes without one, and a hidden agent's chat is in no view.
    if (hiddenAgents().some((agent) => agent.id === chatId)) {
        foundTextDialog.set({ kind: 'plan', endpointId, chatId, planId });

        return;
    }

    focusChat(chatId);
    openPlanFromPill(chatId, planId);

    const plan = findPlan(endpointId, chatId, planId);

    if (stepId !== undefined && plan) {
        revealPlanStep(planViewKey(endpointId, chatId, planId), plan, stepId);
    }
}
