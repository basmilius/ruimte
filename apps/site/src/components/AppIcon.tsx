/** The app icon, from its dark render. */
export function AppIcon({ size, className = '' }: { readonly size: number; readonly className?: string }) {
    return <img src="/app-icon.webp" width={size} height={size} alt="" draggable={false} className={`shrink-0 ${className}`} />;
}
