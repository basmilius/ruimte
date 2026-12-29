export interface DiffLine {
    readonly old?: number;
    readonly now?: number;
    readonly text: string;
}

/** The lines of a unified diff: both line numbers, the sign and the code on the tint of its side. `narrow` leaves out the old number. */
export function DiffLines({ lines, narrow = false }: { readonly lines: readonly DiffLine[]; readonly narrow?: boolean }) {
    return lines.map(({ old, now, text }) => (
        <div key={`${old}:${now}`} className={`flex ${old === undefined ? 'bg-status-idle/12' : now === undefined ? 'bg-status-error/12' : ''}`}>
            {!narrow && <span className="w-9 shrink-0 text-right text-text-faint">{old}</span>}
            <span className="w-9 shrink-0 text-right text-text-faint">{now}</span>
            <span className="w-7 shrink-0 text-center text-text-faint">{old === undefined ? '+' : now === undefined ? '-' : ''}</span>
            <span className="whitespace-pre text-text">{text}</span>
        </div>
    ));
}
