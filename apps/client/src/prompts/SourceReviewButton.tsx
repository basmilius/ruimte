import { Button, FormError, Icon } from '@adecore/ui';
import { ChevronRight } from 'lucide-react';
import type { SourceReview } from '@/prompts/source-review';

/* On a row of its own, since a source's title may be long and the answers to the card itself have to stay on one line. */
export function SourceReviewButton({ review, disabled }: { review: SourceReview; disabled: boolean }) {
    if (review.offer === null) {
        return null;
    }

    return (
        <div className="flex min-w-0 shrink-0 flex-col gap-2">
            <Button size="sm" className="w-full min-w-0 justify-between" disabled={disabled || review.loading} onClick={review.show}>
                <span className="min-w-0 truncate">{review.offer}</span>
                <Icon icon={ChevronRight} size={12} className="shrink-0" />
            </Button>
            {review.failure !== null && <FormError className="break-words">{review.failure}</FormError>}
        </div>
    );
}
