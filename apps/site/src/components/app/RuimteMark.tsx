/** The R of Ruimte beside Lucide icons, without the seam between its arrow and bow, which closes up at this size. */
export function RuimteMark({ size }: { readonly size: number }) {
    return (
        <svg viewBox="0 0 512 512" width={size} height={size} fill="currentColor" className="shrink-0" aria-hidden>
            <path d="M32 32H286C495 32 526 270 363 341L480 480H326L196 320H262C381 320 381 128 262 128H144L240 224L32 432V295L103 224L32 153Z" />
        </svg>
    );
}
