import { dlopen, FFIType, read, type Pointer } from 'bun:ffi';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/*
 * One daemon per `$RUIMTE_HOME`: each keeps its stores in memory and writes them whole, so a second one
 * would write over the first. The operating system holds the lock and lets go of it when the process
 * ends, however it ends, so no lock is ever left behind and no pid has to be judged alive.
 */

const LOCK_FILE = 'daemon.lock';
// A file of its own, since nobody else can open a locked file on Windows.
const HOLDER_FILE = 'daemon.json';

const HomeHolderSchema = z.object({
    pid: z.number().int().nullable(),

    /* Null for a daemon that asked for any free port. */
    port: z.number().int().nullable()
});
export type HomeHolder = z.infer<typeof HomeHolderSchema>;

export type HomeHold = { release(): void } | { holder: HomeHolder };

type Lock = { release(): void } | 'taken' | 'unsupported';

// <sys/file.h>, the same on macOS and Linux.
const LOCK_EX = 2;
const LOCK_NB = 4;

/* `flock` belongs to the open file, which Bun opens close-on-exec, so a process the daemon starts never keeps the lock. */
function posixLock(path: string): Lock {
    const darwin = process.platform === 'darwin';
    const errnoName = darwin ? '__error' : '__errno_location';
    const wouldBlock = darwin ? 35 : 11;
    const { symbols } = dlopen(darwin ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6', {
        flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
        [errnoName]: { args: [], returns: FFIType.ptr }
    });
    const file = openSync(path, 'a', 0o600);

    if (symbols.flock!(file, LOCK_EX | LOCK_NB) === 0) {
        return { release: () => closeSync(file) };
    }

    const errno = read.i32(symbols[errnoName]!() as Pointer, 0);
    closeSync(file);

    return errno === wouldBlock ? 'taken' : 'unsupported';
}

const GENERIC_WRITE = 0x40000000;
const OPEN_ALWAYS = 4;
const FILE_ATTRIBUTE_NORMAL = 0x80;
const ERROR_SHARING_VIOLATION = 32;

/* A handle that shares nothing: every other open of the file fails until it closes. Without security attributes no child inherits it. */
function windowsLock(path: string): Lock {
    const { symbols } = dlopen('kernel32.dll', {
        CreateFileW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.ptr },
        CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
        GetLastError: { args: [], returns: FFIType.u32 }
    });
    const handle = symbols.CreateFileW(Buffer.from(`${path}\0`, 'utf16le'), GENERIC_WRITE, 0, null, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, null);

    if (typeof handle !== 'number' || handle <= 0 || !Number.isSafeInteger(handle)) {
        return symbols.GetLastError() === ERROR_SHARING_VIOLATION ? 'taken' : 'unsupported';
    }

    return { release: () => void symbols.CloseHandle(handle) };
}

function readHolder(path: string): HomeHolder {
    try {
        return HomeHolderSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
        // The holder has the lock a moment before it wrote down who it is.
        return { pid: null, port: null };
    }
}

/**
 * Takes the home for this process, until `release` or the end of the process, or answers who has it.
 * A disk without locks (some network and container mounts) gets a warning and no lock, since a machine
 * that ran there has to keep starting.
 */
export function holdHome(home: string, port: number): HomeHold {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const lockPath = join(home, LOCK_FILE);
    const holderPath = join(home, HOLDER_FILE);
    const lock = process.platform === 'win32' ? windowsLock(lockPath) : posixLock(lockPath);

    if (lock === 'taken') {
        return { holder: readHolder(holderPath) };
    }

    if (lock === 'unsupported') {
        console.warn(`${home} is on a disk without file locks, so nothing stops a second machine from using it. Never start two on it.`);
    }

    const self: HomeHolder = { pid: process.pid, port: port === 0 ? null : port };
    writeFileSync(holderPath, `${JSON.stringify(self)}\n`, { mode: 0o600 });

    return lock === 'unsupported' ? { release: () => undefined } : lock;
}
