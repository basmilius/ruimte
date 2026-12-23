/* oxlint-disable react/only-export-components -- gone once `Icon` takes a name. */
import { forwardRef, type ReactNode, type SVGProps } from 'react';

function icon(paths: ReactNode) {
    return forwardRef<SVGSVGElement, SVGProps<SVGSVGElement>>(function TestbenchIcon(props, ref) {
        return (
            <svg
                ref={ref}
                width={16}
                height={16}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                {...props}
            >
                {paths}
            </svg>
        );
    });
}

export const PlayIcon = icon(<path d="M6 4v16l14-8z" />);
export const StopIcon = icon(<rect x="6" y="6" width="12" height="12" rx="2" />);
export const CursorIcon = icon(<path d="M9 4c2 0 3 1 3 3v10c0 2-1 3-3 3M15 4c-2 0-3 1-3 3M15 20c-2 0-3-1-3-3" />);
export const TerminalIcon = icon(<path d="m5 7 5 5-5 5M13 17h6" />);
export const WarningIcon = icon(<path d="M12 4 2.5 20h19zM12 10v4M12 17v.01" />);
export const ChevronIcon = icon(<path d="m9 6 6 6-6 6" />);

export const PassedIcon = icon(<path d="m5 12 5 5 9-10" />);
export const FailedIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);
export const SkippedIcon = icon(<path d="M6 12h12" />);
export const UnknownIcon = icon(<circle cx="12" cy="12" r="3" />);
