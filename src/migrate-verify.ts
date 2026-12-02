import type { Deps } from "./harness.ts";
import { POLL_MS, type MigrateOpts } from "./migrate-capture.ts";
import { agentModel } from "./migrate-model.ts";
import type { Probe, SessionRef } from "./runtime/types.ts";

export const VERIFY_MS = 3 * 60_000;

/** The new session reaches idle or working within VERIFY_MS; a required model must match its effective --model. */
export async function verify(d: Deps, ref: SessionRef, opts: MigrateOpts): Promise<string | undefined> {
  const rt = d.runtimes.for(ref);
  const deadline = d.now() + VERIFY_MS;
  for (;;) {
    let probe: Probe | undefined;
    try {
      probe = await rt.probe(ref);
    } catch {
      probe = undefined;
    }
    if (probe !== undefined) {
      const model = agentModel(probe);
      if (probe.status === "idle" || probe.status === "working") {
        if (opts.requireModel === undefined || model.value === opts.requireModel) return undefined;
      }
      if (d.now() >= deadline) {
        if (opts.requireModel !== undefined && (probe.status === "idle" || probe.status === "working")) {
          if (model.value === opts.requireModel) return undefined;
          return `model ${opts.requireModel} is not the replacement's effective --model (${model.why || "mismatch"})`;
        }
        return `never reached idle or working within 3 min (last: ${probe.status})`;
      }
    } else if (d.now() >= deadline) {
      return "probe failed for 3 min";
    }
    await opts.sleep(POLL_MS);
  }
}
