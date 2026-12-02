import type { Deps } from "./harness.ts";
import { agentModel } from "./migrate-model.ts";
import type { Probe, SessionRef } from "./runtime/types.ts";

export type ReplacementCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly why: string; readonly unknown: boolean };

const notFound = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { kind?: string }).kind === "not_found";

const probeOf = async (d: Deps, ref: SessionRef): Promise<Probe | { readonly status: "gone" } | undefined> => {
  try {
    return await d.runtimes.for(ref).probe(ref);
  } catch (e) {
    return notFound(e) ? { status: "gone" } : undefined;
  }
};

/** A switched journal is only closed over a live replacement; a dead or stuck one leaves the source as the lead. */
export async function replacementWhy(
  d: Deps,
  ref: SessionRef,
  required: string | undefined,
): Promise<ReplacementCheck> {
  const probe = await probeOf(d, ref);
  if (probe === undefined) return { ok: false, unknown: true, why: "replacement health is unknown" };
  if (probe.status === "gone" || probe.status === "shell")
    return { ok: false, unknown: false, why: "replacement is gone" };
  if (probe.status !== "idle" && probe.status !== "working" && probe.status !== "blocked")
    return { ok: false, unknown: false, why: `replacement is ${probe.status}` };
  if (required !== undefined) {
    const model = agentModel(probe);
    if (model.value !== required)
      return {
        ok: false,
        unknown: false,
        why: `model ${required} is not the replacement's effective --model (${model.why || "mismatch"})`,
      };
  }
  return { ok: true };
}

/** Loops are plain processes: only a missing session disqualifies the replacement. */
export async function loopReplacementWhy(d: Deps, ref: SessionRef): Promise<ReplacementCheck> {
  const probe = await probeOf(d, ref);
  if (probe === undefined) return { ok: false, unknown: true, why: "replacement health is unknown" };
  return probe.status === "gone" ? { ok: false, unknown: false, why: "replacement is gone" } : { ok: true };
}
