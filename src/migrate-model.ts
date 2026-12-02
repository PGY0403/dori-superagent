import type { Probe } from "./runtime/types.ts";

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--thinking",
  "--append-system-prompt",
  "--system-prompt",
  "--session",
  "--config",
  "--profile",
  "--provider",
  "--agent",
]);

export type ModelArg = { readonly value?: string; readonly why: string };

/** The effective `--model` until `--`; unknown long options, conflicts, and missing values are refused. */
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
    if (a.startsWith("--")) {
      if (VALUE_FLAGS.has(a)) {
        i++;
        continue;
      }
      return { why: "unknown option" };
    }
  }
  return value === undefined ? { why: "no --model before the prompt" } : { value, why: "" };
}

export type AgentModel = ModelArg;

const stem = (value: string): string => (value.split("/").pop() ?? value).toLowerCase().replace(/\.[^.]*$/, "");

/**
 * The effective model of the one foreground process whose executable is exactly the reported agent. The argv must have
 * preserved boundaries and the runtime must have reported the agent itself; a helper, a suffixed executable, a
 * foreground-name fallback, multiple candidates, a non-exact argv, or an unprovable model are all unknown.
 */
export function agentModel(probe: Probe): AgentModel {
  const agent = probe.agent;
  if (agent === undefined) return { why: "agent unknown" };
  if (probe.agentReported !== true) return { why: "agent not reported" };
  if (probe.foregroundExact !== true) return { why: "foreground argv not exact" };
  const want = agent.toLowerCase();
  const named = (probe.foreground ?? []).filter((p) => stem(p.argv[0] ?? p.name) === want);
  if (named.length === 0) return { why: "agent process not found" };
  if (named.length > 1) return { why: "agent process ambiguous" };
  return modelBeforePrompt(named[0]!.argv);
}
