import type { SessionFs, SpawnChatProcess, suggestChatTitle } from '@adecore/agents/chat';
import type { Clock } from '@adecore/agents/coordination';
import type { ChatProvider, CliDetection, ProviderAccountsOptions, ProviderAccountsService } from '@adecore/agents/providers';
import type { LimitsUpdate, UsageMonitorOptions } from '@adecore/agents/usage';
import type { BrowserRunSeam } from '../browser-runs/page-driver.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import type { MachineBuiltIn } from '../extensions/built-ins.ts';
import type { LinuxRuntimes } from '../extensions/linux-runtime.ts';
import type { RunMachineStep } from '../extensions/machine-steps.ts';
import type { Checkpoints } from '../git/checkpoints.ts';
import type { GhRunner } from '../git/github.ts';
import type { WorktreeAgents } from '../git/worktree-merge.ts';
import type { Worktrees } from '../git/worktrees.ts';
import type { RunCommand } from '../language/runtime.ts';
import type { OutboxWork } from '../outbox/outbox.ts';
import type { ConnectPeer } from '../peer/giver/connect-peer.ts';
import type { RemoteConnections } from '../peer/giver/remote-connections.ts';
import type { ClosedLidSystem } from '../power/closed-lid.ts';
import type { HeldProcess, KeepAwakeBlock } from '../power/keep-awake.ts';
import type { ProjectOverlays } from '../projects/overlays.ts';
import type { ProjectLinks, ProjectStore } from '../projects/project-store.ts';
import type { refreshAgentModels } from '../providers/model-refresh.ts';
import type { PtyAdapter } from '../pty/pty.ts';
import type { SourceAddressLookup } from '../pulsar/ipv6-routes.ts';
import type { SkillDisk } from '../skills/skill-disk.ts';
import type { ProjectSource } from '../telemetry/reporter.ts';
import type { RenderLauncher } from '../visuals/renderer.ts';
import type { OpenAiLive } from '../voice/openai-live.ts';
import type { PublicWeb } from '../web/public-get.ts';

/*
 * What the wiring tells that something happened, for a caller that waits on it or writes it down.
 * The daemon logs; a test collects.
 */
export interface WiringObservers {
    /* Every piece of work after it is on the outbox's disk. */
    enqueued(work: OutboxWork): void;
    /* An unused fork a deleted node took along, so a caller can wait for the removal. */
    dropped(drop: Promise<void>): void;
    /* A prune of a store that failed. */
    failed(what: string, error: unknown): void;
    /* Attention raised on a node, beside the push to a phone. */
    alerted(target: 'chat' | 'terminal', nodeId: string, title: string, body: string): void;
    /* The log of what ends the agents a node opened. */
    log(line: string): void;
    /* What a running turn says about the plan of its account. */
    limits(update: LimitsUpdate): void;
}

/* What the accounts of the CLIs are built from, which only the wiring of the providers knows. */
interface AccountsInput {
    home: string;
    providers: ProviderAccountsOptions['providers'];
    install: NonNullable<ProviderAccountsOptions['install']>;
    ownsSettings: NonNullable<ProviderAccountsOptions['ownsSettings']>;
}

interface WorktreesInput {
    home: string;
    agents: WorktreeAgents;
    now(): number;
    checkoutRoot(): string | null;
    foreign: NonNullable<ConstructorParameters<typeof Worktrees>[4]>;
}

/* What a project store is made from: the services that follow it, and the files it lays over a document. */
interface ProjectStoreInput {
    home: string;
    links: ProjectLinks;
    overlays: ProjectOverlays;
}

/*
 * Everything a test replaces in the daemon, in one object. `startDaemon` hands the real values
 * (`productionSeams`), a test builds its own (`testSeams`), and `wireDaemon` wires the same modules
 * either way, so a port a module needs is passed to it from here and not given a default there.
 */
export interface DaemonSeams {
    clock: Clock;
    random(): number;
    env: Record<string, string | undefined>;
    pty: PtyAdapter;
    chatSpawn: SpawnChatProcess;
    providers: {
        /* How a CLI is found and asked for its version; null leaves it to each provider. */
        detect: ((command: string) => Promise<CliDetection>) | null;
        /* Providers in place of the built-in ones of their kind. */
        added: readonly ChatProvider[];
        /* What `codex --help` prints, which decides the terminal flags Codex takes; null runs the real Codex. */
        codexHelp: ((executable: string) => Promise<string>) | null;
        /* Asks the agents whose models change on the vendor's side for them again, by starting them; null asks none. */
        refreshModels: typeof refreshAgentModels | null;
    };
    accounts(input: AccountsInput): ProviderAccountsService;
    git: {
        worktrees(input: WorktreesInput): Worktrees;
        checkpoints(home: string, machineHome: MachineHome): Checkpoints;
        /* The repository a file is in, for who wrote which lines. */
        repositoryOf(directory: string): Promise<string | null>;
        /* Whether a program on this machine answers on a port. */
        portAnswers(port: number): Promise<boolean>;
        /* Runs the person's own `gh`, through which every read of GitHub goes. */
        gh: GhRunner;
    };
    projectStore(input: ProjectStoreInput): ProjectStore;
    nameChat: typeof suggestChatTitle;
    usage: {
        /* How the plan of a CLI's account is read; null starts the CLI and asks it. */
        probe: UsageMonitorOptions['probe'] | null;
    };
    language: {
        run: RunCommand;
        /* Where a toolchain's program may be. */
        findProgram(program: string): string[];
    };
    visualLauncher: RenderLauncher;
    /* The browsers agents run (`browser_run`), with how a name is looked up for them. */
    browserRuns: BrowserRunSeam;
    /* Where the skills Ruimte ships are written under the machine's home. */
    skillDisk: SkillDisk;
    voiceLive: OpenAiLive;
    /* What holds the machine awake and keeps it on with the lid closed: `caffeinate`, `pmset` and `sudo` on a real Mac. */
    power: {
        hold(): (block: KeepAwakeBlock) => HeldProcess;
        closedLid(home: string, uid: number): ClosedLidSystem;
    };
    machine: {
        /* The hardware's name in a person's words. */
        model(): Promise<string | null>;
        sessionFs(): Promise<SessionFs>;
    };
    /* The built-in extensions the daemon carries (`extensions/built-ins.ts`); a test brings a fixture of its own or none. */
    builtIns: readonly MachineBuiltIn[];
    /* The folders of the checkout whose extensions are Ruimte's own development extensions; none in a compiled daemon. */
    developmentExtensions: readonly string[];
    /* Runs one program of a machine start an extension described, to its end. */
    machineSteps: RunMachineStep;
    /* Where Ruimte for Linux comes from for a machine source: this checkout compiled, or npm for a compiled daemon. */
    linuxRuntimes(home: string): LinuxRuntimes;
    network: {
        /* Which address of this machine the system sends from, which decides the routes a direct connection offers. */
        sourceAddress: SourceAddressLookup;
    };
    /* The public web, as a card on Home reads a feed from it. */
    web: PublicWeb;
    /* The links to other machines, which a test replaces by one it controls. */
    remote: {
        connections(real: RemoteConnections): Pick<RemoteConnections, 'link'>;
        reconnect(real: ConnectPeer): Pick<ConnectPeer, 'owe'>;
    };
    peerNotify(real: (machineId: string, nodeId: string) => void): (machineId: string, nodeId: string) => void;
    observers: WiringObservers;
    /* What a fatal report leaves out, told as soon as each is known, so a crash later in the wiring is redacted too. */
    redactions: {
        secret(secret: string): void;
        projects(source: ProjectSource): void;
    };
}
