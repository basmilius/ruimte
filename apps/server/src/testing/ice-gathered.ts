import type { RTCPeerConnection } from 'werift';

/* Resolves once the peer has every candidate, so its description can cross without a trickle. */
export function iceGathered(peer: RTCPeerConnection): Promise<void> {
    return new Promise((resolve) => {
        if (peer.iceGatheringState === 'complete') {
            resolve();

            return;
        }

        const subscription = peer.iceGatheringStateChange.subscribe((state) => {
            if (state === 'complete') {
                subscription.unSubscribe();
                resolve();
            }
        });
    });
}
