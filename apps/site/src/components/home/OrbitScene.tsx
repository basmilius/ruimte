'use client';

import { Globe, Laptop, Server, Smartphone, Tablet, type LucideIcon } from 'lucide-react';
import { usePlayback } from '../film/playback.ts';
import { Stage } from '../film/Stage.tsx';

const CENTER = { x: 290, y: 250 } as const;

/* The rings lean as the galaxy at the top of the page does. */
const LEAN = -16;
const FLATNESS = 0.5;

interface Orbit {
    readonly radius: number;
    readonly route: string;

    /* Seconds a signal takes to go round. */
    readonly seconds: number;
    readonly devices: readonly { readonly name: string; readonly icon: LucideIcon; readonly at: number }[];
}

const ORBITS: readonly Orbit[] = [
    {
        radius: 162,
        route: 'Local network',
        seconds: 22,
        devices: [
            { name: 'Desktop app', icon: Laptop, at: 192 },
            { name: 'iPad', icon: Tablet, at: 330 }
        ]
    },
    {
        radius: 270,
        route: 'Through your account',
        seconds: 34,
        devices: [
            { name: 'iPhone', icon: Smartphone, at: 312 },
            { name: 'station.ruimte.app', icon: Globe, at: 140 }
        ]
    }
];

function placeOn(radius: number, degrees: number): { readonly x: number; readonly y: number } {
    const [angle, lean] = [(degrees * Math.PI) / 180, (LEAN * Math.PI) / 180];
    const [x, y] = [Math.cos(angle) * radius, Math.sin(angle) * radius * FLATNESS];

    return { x: CENTER.x + x * Math.cos(lean) - y * Math.sin(lean), y: CENTER.y + x * Math.sin(lean) + y * Math.cos(lean) };
}

export function OrbitScene() {
    return (
        <Stage
            width={580}
            height={500}
            label="A machine in the middle with two rings around it: on the local network and through your account. The desktop app and an iPad are on the inner ring, an iPhone and station.ruimte.app on the outer."
        >
            <Orbits />
        </Stage>
    );
}

function Orbits() {
    const { playing, still } = usePlayback();

    return (
        <div className="absolute inset-0 text-[15px]">
            <svg viewBox="0 0 580 500" className="absolute inset-0 overflow-visible" aria-hidden>
                {ORBITS.map(({ radius, seconds }, i) => (
                    <g key={radius} transform={`translate(${CENTER.x} ${CENTER.y}) rotate(${LEAN})`}>
                        <ellipse rx={radius} ry={radius * FLATNESS} fill="none" stroke="var(--text)" strokeOpacity={0.34 - i * 0.07} />
                        {!still && (
                            <circle
                                r={2.5}
                                fill="#fff"
                                className="orbit"
                                style={{
                                    offsetPath: `path("M ${radius} 0 A ${radius} ${radius * FLATNESS} 0 1 1 ${-radius} 0 A ${radius} ${radius * FLATNESS} 0 1 1 ${radius} 0")`,
                                    animationDuration: `${seconds}s`,
                                    animationPlayState: playing ? 'running' : 'paused'
                                }}
                            />
                        )}
                    </g>
                ))}
            </svg>

            <div
                className="absolute flex w-[132px] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1.5 rounded-xl border border-border-strong bg-surface py-3 shadow-node"
                style={{ left: CENTER.x, top: CENTER.y }}
            >
                <Server size={20} strokeWidth={1.5} className="text-text" />
                <span className="font-medium text-text">build-box</span>
            </div>

            {ORBITS.map(({ radius, route }) => {
                const { x, y } = placeOn(radius, 90);

                return (
                    <span
                        key={route}
                        className="absolute -translate-x-1/2 -translate-y-1/2 bg-ground px-2 text-[14px] whitespace-nowrap text-text-muted"
                        style={{ left: x, top: y }}
                    >
                        {route}
                    </span>
                );
            })}

            {ORBITS.flatMap(({ radius, devices }) =>
                devices.map(({ name, icon: Icon, at }) => {
                    const { x, y } = placeOn(radius, at);

                    return (
                        <span
                            key={name}
                            className="absolute flex h-10 -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-border-strong bg-surface-raised px-3.5 whitespace-nowrap text-text"
                            style={{ left: x, top: y }}
                        >
                            <Icon size={16} strokeWidth={1.5} className="text-text-muted" />
                            {name}
                        </span>
                    );
                })
            )}
        </div>
    );
}
