import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { migrate } from "../src/migrate.ts";
import { refText } from "../src/refs.ts";
import { readJournal, writeJournal } from "../src/store-journal.ts";
import { href } from "./fake.ts";
import { terminal } from "./fake-hc.ts";
import { migrateWorld, OLD } from "./migrate-setup.ts";

/** migrateWorld plus duty (w1:p2), the duty loop (w1:p4) and the hourly loop (w1:p5), all on herdr. */
function rolesWorld() {
  const m = migrateWorld();
  m.w.addPane("w1:p2", "idle");
  m.w.addPane("w1:p4", "shell");
  m.w.addPane("w1:p5", "shell");
  m.d.store.setRole("duty", href("w1:p2"));
  m.d.store.setRole("duty-loop", href("w1:p4"));
  m.d.store.setRole("hourly-loop", href("w1:p5"));
  const order = () =>
    m.w.calls.flatMap((c) =>
      c.cmd === "hc" && c.argv[1] === "run"
        ? [`open ${c.argv.find((a) => a.startsWith("dori.role="))}`]
        : c.cmd === "herdr" && c.argv[1] === "close"
          ? [`close ${c.argv[2]}`]
          : [],
    );
  return { ...m, order };
}

describe("dori migrate: roles and loops", () => {
  test("duty-loop: the old loop is closed before the new one opens", async () => {
    const { d, lines, opts, order } = rolesWorld();
    expect(await migrate(d, { role: "duty-loop" }, opts())).toBe(0);
    expect(order()).toEqual(["close w1:p4", "open dori.role=duty-loop"]);
    expect(lines).toEqual(["MIGRATED duty-loop w1:p4 -> hc:t1"]);
    expect(refText(d.store.roles()["duty-loop"]!)).toBe("hc:t1");
    expect(readJournal(d.store.root, "duty-loop")).toBeUndefined();
  });

  test("hourly-loop: the new loop opens before the old one is closed", async () => {
    const { w, d, opts, order } = rolesWorld();
    expect(await migrate(d, { role: "hourly-loop" }, opts())).toBe(0);
    expect(order()).toEqual(["open dori.role=hourly-loop", "close w1:p5"]);
    expect(w.hc.sent[0]!.text).toBe("dori loop");
  });

  test("lead: handoff from its prompt file, roles.json switched, its inbox moved", async () => {
    const { w, d, lines, opts } = rolesWorld();
    d.store.saveInbox(href("w1:p1"), [{ at: 1, from: "k", text: "[REPORT k] hi" }]);
    expect(await migrate(d, { role: "lead" }, opts())).toBe(0);
    expect(lines).toEqual(["MIGRATED lead w1:p1 -> hc:t1"]);
    expect(refText(d.store.roles().lead!)).toBe("hc:t1");
    const start = w.hc.sent[0]!.text;
    expect(start).toStartWith("omo --append-system-prompt ");
    const brief = start.split(" ").at(-1)!.replaceAll("'", "");
    expect(readFileSync(brief, "utf8")).toContain("## Handoff");
    expect(d.store.queued({ runtime: "hc", id: "t1" }).map((m) => m.text)).toEqual(["[REPORT k] hi"]);
  });

  test("--cwd/--space move a role within one runtime instead of SKIP", async () => {
    const { w, d, lines, opts } = rolesWorld();
    w.hc.terminals.set("t9", terminal({ cwd: "/home/aip/projects/KST" }));
    d.store.setRole("lead", { runtime: "hc", id: "t9" });
    expect(await migrate(d, { role: "lead" }, opts({ cwd: "/home/aip/spaces/general", space: "총괄" }))).toBe(0);
    expect(lines).toEqual(["MIGRATED lead hc:t9 -> hc:t1"]);
    expect(refText(d.store.roles().lead!)).toBe("hc:t1");
    const run = w.hc.calls.find((args) => args[0] === "run")!;
    expect(run).toContain("/home/aip/spaces/general");
    expect(run).toContain("space=총괄");
  });

  test("DORI_LEAD_AGENT_CMD pins a migrated lead only; Duty keeps the shared command", async () => {
    const { w, d, opts } = rolesWorld();
    const old = process.env["DORI_LEAD_AGENT_CMD"];
    process.env["DORI_LEAD_AGENT_CMD"] = "omo --model chatgpt-subscription/gpt-6.2-sol:high";
    try {
      expect(await migrate(d, { role: "lead" }, opts())).toBe(0);
      expect(w.hc.sent[0]!.text).toStartWith(
        "omo --model chatgpt-subscription/gpt-6.2-sol:high --append-system-prompt ",
      );
      expect(await migrate(d, { role: "duty" }, opts())).toBe(0);
      expect(w.hc.sent[1]!.text).toStartWith("omo --append-system-prompt ");
      expect(w.hc.sent[1]!.text).not.toContain("gpt-6.2-sol");
    } finally {
      if (old === undefined) delete process.env["DORI_LEAD_AGENT_CMD"];
      else process.env["DORI_LEAD_AGENT_CMD"] = old;
    }
  });

  test("--require-model rolls back when the new argv lacks it, and switches when it carries it", async () => {
    const miss = rolesWorld();
    expect(
      await migrate(miss.d, { role: "lead" }, miss.opts({ cwd: "/neutral", requireModel: "gpt-6.2-sol:high" })),
    ).toBe(3);
    expect(miss.lines[0]).toStartWith(
      "MIGRATE_ROLLBACK lead hc:t1 model gpt-6.2-sol:high is not the replacement's effective --model (saw: none)",
    );
    expect(refText(miss.d.store.roles().lead!)).toBe("w1:p1");
    expect(miss.w.hc.terminals.size).toBe(0);

    const hit = rolesWorld();
    hit.state.onSleep = () => {
      const t = hit.w.hc.terminals.get("t1");
      if (t) t.foreground = { name: "omo", argv: ["omo", "--model", "gpt-6.2-sol:high"], pid: 4242 };
    };
    expect(
      await migrate(hit.d, { role: "lead" }, hit.opts({ cwd: "/neutral", requireModel: "gpt-6.2-sol:high" })),
    ).toBe(0);
    expect(hit.lines).toEqual(["MIGRATED lead w1:p1 -> hc:t1"]);
    expect(refText(hit.d.store.roles().lead!)).toBe("hc:t1");
  });

  test("--require-model checks the --model option only and never prints the rest of the argv", async () => {
    const { w, d, lines, opts, state } = rolesWorld();
    state.onSleep = () => {
      const t = w.hc.terminals.get("t1");
      if (t)
        t.foreground = {
          name: "omo",
          argv: ["omo", "--append-system-prompt", "SECRET-PROMPT gpt-6.2-sol:high", "--model", "other"],
          pid: 1,
        };
    };
    expect(await migrate(d, { role: "lead" }, opts({ cwd: "/neutral", requireModel: "gpt-6.2-sol:high" }))).toBe(3);
    expect(lines[0]).toContain("saw: other");
    expect(lines[0]).not.toContain("SECRET-PROMPT");
  });

  test("exactly one target is required; placement/model flags cannot ride along with a lane or --all", async () => {
    const { w, d, opts } = rolesWorld();
    await expect(migrate(d, { lane: "k", role: "lead" }, opts())).rejects.toThrow(/exactly one of --lane/);
    await expect(migrate(d, { lane: "k" }, opts({ cwd: "/neutral", space: "총괄" }))).rejects.toThrow(
      /apply to --role only/,
    );
    await expect(migrate(d, { all: true }, opts({ cwd: "/neutral" }))).rejects.toThrow(/apply to --role only/);
    expect(w.hc.terminals.size).toBe(0);
  });

  test("--space and --require-model need an explicit --cwd; loops have no agent to verify", async () => {
    const { d, opts } = rolesWorld();
    await expect(migrate(d, { role: "lead" }, opts({ space: "총괄" }))).rejects.toThrow(/need --cwd/);
    await expect(migrate(d, { role: "lead" }, opts({ requireModel: "m:high" }))).rejects.toThrow(/need --cwd/);
    await expect(migrate(d, { role: "duty-loop" }, opts({ cwd: "/neutral", requireModel: "m:high" }))).rejects.toThrow(
      /needs an agent role/,
    );
  });

  test("a retry reuses the journal's cwd/space/model and refuses conflicting flags", async () => {
    const conflict = rolesWorld();
    writeJournal(conflict.d.store.root, {
      name: "lead",
      kind: "role",
      phase: "hold",
      from: href("w1:p1"),
      to: "hc",
      at: 1,
      cwd: "/neutral",
      space: "총괄",
      requireModel: "gpt-6.2-sol:high",
    });
    await expect(migrate(conflict.d, { role: "lead" }, conflict.opts({ cwd: "/elsewhere" }))).rejects.toThrow(
      /in progress with --cwd \/neutral/,
    );

    const resumed = rolesWorld();
    writeJournal(resumed.d.store.root, {
      name: "lead",
      kind: "role",
      phase: "hold",
      from: href("w1:p1"),
      to: "hc",
      at: 1,
      cwd: "/neutral",
      space: "총괄",
      requireModel: "gpt-6.2-sol:high",
    });
    resumed.state.onSleep = () => {
      const t = resumed.w.hc.terminals.get("t1");
      if (t) t.foreground = { name: "omo", argv: ["omo", "--model", "gpt-6.2-sol:high"], pid: 1 };
    };
    expect(await migrate(resumed.d, { role: "lead" }, resumed.opts())).toBe(0);
    const run = resumed.w.hc.calls.find((args) => args[0] === "run")!;
    expect(run).toContain("/neutral");
    expect(run).toContain("space=총괄");
  });

  test("--all: lanes first, then lead and duty, the loops last", async () => {
    const { d, lines, opts } = rolesWorld();
    expect(await migrate(d, { all: true }, opts())).toBe(0);
    expect(lines.map((l) => l.split(" ").slice(0, 2).join(" "))).toEqual([
      "MIGRATED k",
      "MIGRATED lead",
      "MIGRATED duty",
      "MIGRATED duty-loop",
      "MIGRATED hourly-loop",
    ]);
  });
});

describe("dori migrate --resume and refusals", () => {
  test("--resume is refused when no session path is recorded", async () => {
    const { w, d, opts } = migrateWorld();
    await expect(migrate(d, { lane: "k" }, opts({ resume: true }))).rejects.toThrow(/no recorded session path/);
    expect(readJournal(d.store.root, "k")).toBeUndefined();
    expect(w.hc.terminals.size).toBe(0);
  });

  test("--resume is refused on a working source, never retried as a resume", async () => {
    const { w, d, opts } = migrateWorld("working");
    d.store.saveLane({ ...d.store.lane("k")!, sessionPath: "/s/k.jsonl" });
    await expect(migrate(d, { lane: "k" }, opts({ resume: true }))).rejects.toThrow(/is working/);
    expect(w.panes.get("w1:p3")!.received).toEqual([]);
    expect(w.hc.terminals.size).toBe(0);
  });

  test("--resume on an idle source opens the agent on its recorded session, no checkpoint ask", async () => {
    const { w, d, lines, opts } = migrateWorld();
    d.store.saveLane({ ...d.store.lane("k")!, sessionPath: "/s/k.jsonl" });
    expect(await migrate(d, { lane: "k" }, opts({ resume: true }))).toBe(0);
    expect(w.hc.sent[0]!.text).toBe("omo --session '/s/k.jsonl'");
    expect(w.panes.get("w1:p3")).toBeUndefined();
    expect(lines).toEqual(["MIGRATED k w1:p3 -> hc:t1"]);
  });

  test("a migration already running for the name is refused", async () => {
    const { d, opts } = migrateWorld();
    mkdirSync(join(d.store.root, "migrate"), { recursive: true });
    writeFileSync(
      join(d.store.root, "migrate", "k.lock"),
      JSON.stringify({ pid: process.pid, host: hostname(), at: 1 }),
    );
    await expect(migrate(d, { lane: "k" }, opts())).rejects.toThrow(/another dori migrate of k is running/);
  });

  test("a journal toward another runtime is refused, not overwritten", async () => {
    const { d, opts } = migrateWorld();
    writeJournal(d.store.root, { name: "k", kind: "lane", phase: "hold", from: OLD, to: "herdr", at: 1 });
    await expect(migrate(d, { lane: "k" }, opts())).rejects.toThrow(/in progress toward herdr/);
    expect(readJournal(d.store.root, "k")!.to).toBe("herdr");
  });
});
