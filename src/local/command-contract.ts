import { z } from 'zod';
import { localCapabilitiesStateSchema } from './local-contract.ts';

/** Capability id for controlled command execution (Stage B ticket 04). */
export const COMMAND_CAPABILITY_ID = 'command' as const;
export const RUN_COMMAND_TOOL_ID = 'run_command' as const;
export const COMMAND_TOOL_IDS = [RUN_COMMAND_TOOL_ID] as const;
export type CommandToolId = (typeof COMMAND_TOOL_IDS)[number];

/** Merged stdout+stderr returned to the model; the full log goes to the Task Artifact dir. */
export const MAX_COMMAND_OUTPUT_BYTES = 64 * 1024;

/** Tier 1: read-only programs that never need Approval while app-layer boundaries hold. */
export const TIER1_EXECUTABLES = [
  'ls', 'stat', 'file', 'wc', 'head', 'tail', 'cat', 'rg', 'find', 'du', 'shasum', 'md5', 'git',
] as const;
export type Tier1Executable = (typeof TIER1_EXECUTABLES)[number];

/** `git` subcommands that never mutate the repository. */
export const TIER1_GIT_SUBCOMMANDS = ['status', 'diff', 'log', 'show', 'rev-parse', 'branch'] as const;
/** `git branch` flags that only query; creation/deletion/rename flags demote to Tier 2. */
export const GIT_BRANCH_QUERY_FLAGS = [
  '--list', '-l', '--all', '-a', '--remotes', '-r', '--verbose', '-v', '-vv', '--show-current',
  '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--column',
  '--no-column', '--format', '--omit-empty', '--no-color', '--no-abbrev',
] as const;
/** `git branch` flags that mutate; their presence demotes the whole command to Tier 2. */
export const GIT_BRANCH_MUTATION_FLAGS = [
  '-d', '-D', '--delete', '-m', '-M', '--move', '-c', '-C', '--copy', '-f', '--force',
  '-u', '--set-upstream-to', '--unset-upstream', '--edit-description', '--track', '--no-track',
] as const;
/** `find` actions that execute programs or unlink files; they may never run without Approval. */
export const FIND_FORBIDDEN_FLAGS = ['-exec', '-execdir', '-ok', '-okdir', '-delete'] as const;

/** Tier 3: privilege escalation and host security mutation tools are refused with a 403. */
export const HARD_BLOCKED_EXECUTABLES = [
  'sudo', 'su', 'doas', 'launchctl', 'security', 'csrutil', 'diskutil', 'shutdown', 'reboot',
] as const;
/** Direct destructive removal is never executed; the model must use `fs_trash` instead. */
export const HARD_BLOCKED_REMOVAL_EXECUTABLES = ['rm', 'rmdir'] as const;

export const commandTierSchema = z.union([z.literal(1), z.literal(2)]);
export type CommandTier = z.infer<typeof commandTierSchema>;

const executableArgument = z.string().trim().min(1).max(300);
const commandArgument = z.string().min(1).max(8000);
const toolArgument = z.string().max(4000);
const cwdArgument = z.string().trim().min(1).max(2000);

function validateCommandMode(
  input: {
    executable?: string | undefined;
    command?: string | undefined;
    args?: string[] | undefined;
    shell?: boolean | undefined;
  },
  context: z.RefinementCtx,
) {
  const hasExecutable = input.executable !== undefined;
  const hasCommand = input.command !== undefined;
  if (hasExecutable === hasCommand) {
    context.addIssue({
      code: 'custom',
      path: [hasExecutable ? 'command' : 'executable'],
      message: '必须且只能提供 executable（直调）或 command（shell）之一。',
    });
  }
  if (hasExecutable && input.shell === true) {
    context.addIssue({ code: 'custom', path: ['shell'], message: 'executable 直调模式不接受 shell: true。' });
  }
  if (hasCommand && input.shell !== true) {
    context.addIssue({ code: 'custom', path: ['shell'], message: 'shell 命令必须显式提供 shell: true。' });
  }
  if (hasCommand && input.args?.length) {
    context.addIssue({ code: 'custom', path: ['args'], message: 'shell 命令模式不接受额外 args。' });
  }
}

const runCommandShape = {
  executable: executableArgument.optional(),
  command: commandArgument.optional(),
  args: z.array(toolArgument).max(200).optional(),
  cwd: cwdArgument.optional(),
  shell: z.boolean().optional(),
  allowNetwork: z.boolean().optional(),
  writable: z.boolean().optional(),
};

/** Model-facing `run_command` input; host-owned fields (env/profile/approval) never exist here. */
export const runCommandInputSchema = z.object(runCommandShape).strict().superRefine(validateCommandMode);
export type RunCommandInput = z.infer<typeof runCommandInputSchema>;

export const runCommandActionSchema = z.object({
  name: z.literal(RUN_COMMAND_TOOL_ID),
  ...runCommandShape,
}).strict().superRefine(validateCommandMode);
export type RunCommandAction = z.infer<typeof runCommandActionSchema>;

const relativeArtifactPath = z.string().min(1).max(1000).refine(value =>
  !value.startsWith('/') && !value.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(value)
    && !value.split(/[\\/]/).includes('..'), '命令日志必须是受管产物目录内的相对路径。');

/** Secret-free command evidence persisted on the Run timeline. */
export const commandActionSchema = z.object({
  command: z.string().min(1).max(2000),
  cwd: z.string().min(1).max(2000),
  tier: commandTierSchema,
  network: z.boolean(),
  writable: z.boolean(),
  exitCode: z.number().int().nullable(),
  truncated: z.boolean(),
  logPath: relativeArtifactPath.optional(),
}).strict();
export type CommandAction = z.infer<typeof commandActionSchema>;

/** Approval card content for one Tier 2 command; rendered by both island and workbench cards. */
export type CommandApprovalRequest = {
  actionSummary: string;
  targetApp: string;
  riskReason: string;
  detailLines?: string[];
  sandboxWarning?: string;
};
export type CommandApprovalDecision = {
  approved: boolean;
  cancelled?: boolean;
  reason?: string;
};

/** Renderer-facing OS sandbox probe; the renderer never decides execution authority. */
export const commandSandboxStateSchema = z.object({
  available: z.boolean(),
  platform: z.string().min(1).max(30),
  reason: z.string().max(300).optional(),
}).strict();
export type CommandSandboxState = z.infer<typeof commandSandboxStateSchema>;

/** `local:get-state` view: local file settings plus the controlled-command sandbox gate. */
export const localCapabilitiesStateViewSchema = localCapabilitiesStateSchema.extend({
  commandSandbox: commandSandboxStateSchema,
}).strict();
export type LocalCapabilitiesStateView = z.infer<typeof localCapabilitiesStateViewSchema>;

export const setCommandsEnabledInputSchema = z.object({ enabled: z.boolean() }).strict();
export type SetCommandsEnabledInput = z.infer<typeof setCommandsEnabledInputSchema>;
