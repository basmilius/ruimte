import type { RawProcess } from './sampler.ts';

/* A process of the person that used no CPU, memory or disk yet; two pids never started at the same moment. */
export function procOf(pid: number, patch: Partial<RawProcess> = {}): RawProcess {
    return {
        pid,
        ppid: 1,
        uid: 501,
        startTime: pid * 1000,
        name: `p${pid}`,
        path: null,
        readable: true,
        cpuNs: 0,
        memory: 0,
        diskRead: 0,
        diskWrite: 0,
        ...patch
    };
}
