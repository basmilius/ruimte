import type { LaunchApproval } from '@ruimte/contracts';

/* A person's answer to a card that asks to approve a launch. A yes resolves once the machine approved it and tried to start it. */
export interface LaunchApprovalAnswers {
    approve(endpointId: string, approval: LaunchApproval): Promise<boolean>;
    decline(endpointId: string, requestId: string): Promise<boolean>;
}

let launchAnswers: LaunchApprovalAnswers | undefined;

/*
 * The launches answer their own cards, and sit above the chat that draws one, so the wiring hands the answers in. Home
 * draws the cards too, without a workspace, so this stands apart from the prompts to stay cheap for the start chunk.
 * Returns how to put back what stood before, for a test.
 */
export function provideLaunchApprovalAnswers(answers: LaunchApprovalAnswers): () => void {
    const before = launchAnswers;
    launchAnswers = answers;

    return () => {
        launchAnswers = before;
    };
}

export function launchApprovalAnswersOf(): LaunchApprovalAnswers | undefined {
    return launchAnswers;
}
