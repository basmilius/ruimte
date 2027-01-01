import type { LaunchApproval, LaunchWaiting } from '@ruimte/contracts';

/* A launch a person read beside the one a card is about, with the machine's digest of what they read. */
export type ReadLaunch = Pick<LaunchWaiting, 'launchId' | 'digest'>;

/* A person's answer to a card that asks to approve a launch. A yes resolves once the machine approved it and tried to start it. */
export interface LaunchApprovalAnswers {
    /* With `others`, those launches of the card's source are approved along with it, as the person read them. */
    approve(endpointId: string, approval: LaunchApproval, others?: readonly ReadLaunch[]): Promise<boolean>;
    /* Every launch of the card's source that waits, the card's own included. */
    sourceWaiting(endpointId: string, approval: LaunchApproval): Promise<readonly LaunchWaiting[]>;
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

/* Asks the machine what of the card's source waits, for a person to read before a yes to all of it. */
export async function launchesWaitingWith(endpointId: string, approval: LaunchApproval): Promise<readonly LaunchWaiting[]> {
    return launchAnswers === undefined ? [] : await launchAnswers.sourceWaiting(endpointId, approval);
}
