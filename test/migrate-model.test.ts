import { describe, expect, test } from "bun:test";
import { agentModel, modelBeforePrompt } from "../src/migrate-model.ts";
import type { Probe } from "../src/runtime/types.ts";

const proc = (name: string, argv: string[]) => ({ name, argv });
const probe = (foreground: Probe["foreground"], agent: string | undefined = "omo"): Probe => ({
  status: "idle",
  shellInFront: false,
  ...(agent === undefined ? {} : { agent }),
  ...(foreground === undefined ? {} : { foreground }),
});

describe("agent model gate", () => {
  test("the model option is read before the prompt, after known value flags", () => {
    expect(modelBeforePrompt(["omo", "--model", "m:high", "prompt"])).toBe("m:high");
    expect(modelBeforePrompt(["omo", "--thinking", "high", "--model", "m:high", "--append-system-prompt", "p"])).toBe(
      "m:high",
    );
    expect(modelBeforePrompt(["omo", "--model=m:high", "prompt"])).toBe("m:high");
  });

  test("a helper process's --model cannot satisfy the gate", () => {
    const p = probe([
      proc("bash", ["bash", "-c", "helper --model wanted"]),
      proc("omo", ["omo", "--append-system-prompt", "p"]),
    ]);
    expect(agentModel(p)).toEqual({ why: "no --model before the prompt" });
  });

  test("a --model inside the prompt is not a match", () => {
    const p = probe([proc("omo", ["omo", "--append-system-prompt", "see --model wanted"])]);
    expect(agentModel(p)).toEqual({ why: "no --model before the prompt" });
  });

  test("a whitespace-split prompt does not become a flag", () => {
    const p = probe([proc("omo", ["omo", "--append-system-prompt", "see", "--model", "wanted"])]);
    expect(agentModel(p)).toEqual({ why: "no --model before the prompt" });
  });

  test("multiple agent processes and an unknown agent both fail closed", () => {
    expect(agentModel(probe([proc("omo", ["omo", "--model", "a"]), proc("omo", ["omo", "--model", "b"])]))).toEqual({
      why: "agent process ambiguous",
    });
    expect(
      agentModel({ status: "idle", shellInFront: false, foreground: [proc("omo", ["omo", "--model", "a"])] }),
    ).toEqual({
      why: "agent unknown",
    });
    expect(agentModel(probe([proc("bash", ["bash"])]))).toEqual({ why: "agent process not found" });
  });

  test("the agent's own --model is returned", () => {
    expect(
      agentModel(
        probe([proc("omo", ["omo", "--thinking", "high", "--model", "m:high", "--append-system-prompt", "p"])]),
      ),
    ).toEqual({ value: "m:high", why: "" });
  });
});
