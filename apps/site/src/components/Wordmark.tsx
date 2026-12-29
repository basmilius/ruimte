/** The word Ruimte, whose first letter is the mark, so it never stands beside the mark itself. */
export function Wordmark({ className = '' }: { readonly className?: string }) {
    return (
        <svg viewBox="32 0 2210 488" fill="currentColor" role="img" aria-label="Ruimte" className={`shrink-0 ${className}`}>
            <path d="M32 32H48L240 224L32 432V295L103 224L32 153Z" />
            <path d="M82 32H286C495 32 526 270 363 341L480 480H326L196 320H262C381 320 381 128 262 128H178Z" />
            <path
                transform="translate(501)"
                d="M0 144H108V328C108 370 126 391 160 391C200 391 222 365 222 320V144H330V480H226V438Q193 488 118 488C46 488 0 441 0 359Z"
            />
            <path transform="translate(890)" d="M0 144H108V480H0ZM0 0H108V100H0Z" />
            <path
                transform="translate(1057)"
                d="M0 144H104V187Q138 136 208 136Q278 136 308 195Q345 136 425 136C500 136 544 182 544 263V480H436V290Q436 232 385 232C346 232 326 258 326 300V480H218V290Q218 232 167 232C128 232 108 258 108 300V480H0Z"
            />
            <path transform="translate(1631)" d="M0 144H55V63L163 32V144H239V232H163V354Q163 391 199 391H239V480H173Q55 480 55 371V232H0Z" />
            <path
                transform="translate(1894)"
                fillRule="evenodd"
                d="M345 341H107Q114 407 181 407Q224 407 240 377H343Q315 488 177 488C69 488 0 418 0 312C0 211 72 136 175 136C293 136 355 221 345 341ZM107 275H239Q233 216 175 216Q119 216 107 275Z"
            />
        </svg>
    );
}
