import type { Deps } from "./harness.ts";
import { agentModel } from "./migrate-model.ts";
import type { SessionRef } from "./runtime/types.ts";

/** A switched journal is only closed over a live replacement; a dead or stuck one leaves the source as the lead. */
export async function replacementWhy(
  d: Deps,
  ref: SessionRef,
  required: string | undefined,
): Promise<string | undefined> {
  const probe = await d.runtimes
    .for(ref)
    .probe(ref)
    .catch(() => undefined);
  if (probe === undefined || probe.status === "gone" || probe.status === "shell") return "replacement is gone";
  if (probe.status !== "idle" && probe.status !== "working" && probe.status !== "blocked")
    return `replacement is ${probe.status}`;
  if (required !== undefined) {
    const model = agentModel(probe);
    if (model.value !== required)
      return `model ${required} is not the replacement's effective --model (${model.why || "mismatch"})`;
  }
  return undefined;
}

/** Loops are plain processes: only a missing session disqualifies the replacement. */
export async function loopReplacementWhy(d: Deps, ref: SessionRef): Promise<string | undefined> {
  const probe = await d.runtimes
    .for(ref)
    .probe(ref)
    .catch(() => undefined);
  return probe === undefined || probe.status === "gone" ? "replacement is gone" : undefined;
}
