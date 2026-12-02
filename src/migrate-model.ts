import { namesAgent } from "./runtime/foreground.ts";
import type { Probe } from "./runtime/types.ts";

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--thinking",
  "--append-system-prompt",
  "--session",
  "--config",
  "--profile",
]);

export type ModelArg = { readonly value?: string; readonly why: string };

/** The effective `--model` before any prompt or `--` terminator; conflicting flags and missing values are refused. */
export function modelBeforePrompt(argv: readonly string[]): ModelArg {
  let value: string | undefined;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined) break;
    if (a === "--") break;
    if (a === "--model" || a.startsWith("--model=")) {
      const v = a === "--model" ? argv[i + 1] : a.slice("--model=".length);
      if (v === undefined || v === "") return { why: "--model without a value" };
      if (value !== undefined && value !== v) return { why: "conflicting --model" };
      value = v;
      if (a === "--model") i++;
      continue;
    }
    if (a === "--append-system-prompt" || !a.startsWith("-")) break;
    if (VALUE_FLAGS.has(a)) i++;
  }
  return value === undefined ? { why: "no --model before the prompt" } : { value, why: "" };
}

export type AgentModel = ModelArg;

/**
 * The effective model of the one foreground process that names the reported agent. The argv must have preserved
 * boundaries; multiple candidates, a missing agent name, a non-exact argv, or a `--model` that only appears after the
 * prompt/terminator are all treated as unknown, never as a match.
 */
export function agentModel(probe: Probe): AgentModel {
  const agent = probe.agent;
  if (agent === undefined) return { why: "agent unknown" };
  if (probe.foregroundExact !== true) return { why: "foreground argv not exact" };
  const named = (probe.foreground ?? []).filter((p) => namesAgent([p], agent));
  if (named.length === 0) return { why: "agent process not found" };
  if (named.length > 1) return { why: "agent process ambiguous" };
  return modelBeforePrompt(named[0]!.argv);
}
