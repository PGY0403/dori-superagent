import { namesAgent } from "./runtime/foreground.ts";
import type { Probe } from "./runtime/types.ts";

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--thinking",
  "--append-system-prompt",
  "--session",
  "--config",
  "--profile",
]);

/** The `--model` value that precedes any prompt operand; undefined when absent or ambiguous. */
export function modelBeforePrompt(argv: readonly string[]): string | undefined {
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined) return undefined;
    if (a === "--model") return argv[i + 1];
    if (a.startsWith("--model=")) return a.slice("--model=".length);
    if (a === "--append-system-prompt" || !a.startsWith("-")) return undefined;
    if (VALUE_FLAGS.has(a)) i++;
  }
  return undefined;
}

export type AgentModel = { readonly value?: string; readonly why: string };

/**
 * The effective model of the one foreground process that names the reported agent. Multiple candidates, a missing
 * agent name, or a `--model` that only appears after the prompt are all treated as unknown, never as a match.
 */
export function agentModel(probe: Probe): AgentModel {
  const agent = probe.agent;
  if (agent === undefined) return { why: "agent unknown" };
  const named = (probe.foreground ?? []).filter((p) => namesAgent([p], agent));
  if (named.length === 0) return { why: "agent process not found" };
  if (named.length > 1) return { why: "agent process ambiguous" };
  const value = modelBeforePrompt(named[0]!.argv);
  return value === undefined ? { why: "no --model before the prompt" } : { value, why: "" };
}
