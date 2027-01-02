import { MUGS } from './mugs.ts';

export function Mug({ color, size }: { readonly color: string; readonly size: number }) {
    return (
        <svg viewBox="0 0 64 56" width={size} height={size * 0.875} aria-hidden>
            <path d="M44 17h6a9 9 0 0 1 0 22h-7" fill="none" stroke={color} strokeWidth="5" />
            <path d="M8 8h38v30a12 12 0 0 1-12 12H20A12 12 0 0 1 8 38Z" fill={color} />
            <ellipse cx="27" cy="8.5" rx="19" ry="4" fill="#00000038" />
        </svg>
    );
}

/** The saved carts page on a phone, in points. `broken` keeps each row on one line, which pushes its button off the screen. */
export function SavedCartsPage({ broken = false }: { readonly broken?: boolean }) {
    return (
        <div className="absolute inset-0 overflow-hidden bg-[#faf8f4] px-5 pt-[82px] text-[#1f1d1a]">
            <div className="flex items-center justify-between text-[17px] font-semibold">
                acme
                <span className="text-[15px] font-normal text-[#6d675d]">Cart 0</span>
            </div>
            <div className="mt-7 text-[32px] leading-9 font-semibold tracking-[-0.03em]">Saved carts</div>
            <div className="mt-2 text-[15px] leading-5 text-[#6d675d]">We keep them for 30 days.</div>
            <div className="mt-6 flex flex-col gap-3">
                {MUGS.map(({ name, price, color, ground }) => (
                    <div key={name} className={`flex items-center gap-3 rounded-2xl border border-[#e6e0d5] bg-white p-3 ${broken ? 'w-[452px]' : ''}`}>
                        <span className="grid size-[76px] shrink-0 place-items-center rounded-xl" style={{ background: ground }}>
                            <Mug color={color} size={42} />
                        </span>
                        <span className={broken ? 'w-[220px]' : 'min-w-0 grow'}>
                            <span className="block text-[17px] font-medium">{name}</span>
                            <span className="block text-[15px] text-[#6d675d]">{price}</span>
                        </span>
                        <span className="grid h-10 shrink-0 place-items-center rounded-full bg-[#1f1d1a] px-4 text-[15px] font-medium text-white">Restore</span>
                    </div>
                ))}
            </div>
            {/* The address bar of the browser on the phone. */}
            <div className="absolute inset-x-[21px] bottom-[21px] grid h-[50px] place-items-center rounded-full border border-black/8 bg-white text-[16px]">
                localhost:5173
            </div>
        </div>
    );
}
