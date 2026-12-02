import { describe, expect, test } from "bun:test";
import { migrate } from "../src/migrate.ts";
import { moveInbox } from "../src/migrate-inbox.ts";
import { refText } from "../src/refs.ts";
import { readJournal, writeJournal } from "../src/store-journal.ts";
import { terminal } from "./fake-hc.ts";
import { href } from "./fake.ts";
import { rolesWorld } from "./migrate-setup.ts";

const T9 = { runtime: "hc", id: "t9" } as const;
const T1 = { runtime: "hc", id: "t1" } as const;
const shell = () => terminal({ status: null, reported: false, foreground: { name: "bash", argv: ["bash"], pid: 2 } });

describe("durable rollback and replacement health", () => {
  test("a rollback journal replays inbox and role restoration before cleanup", async () => {
    const { w, d, opts } = rolesWorld();
    w.hc.terminals.set("t9", terminal());
    w.hc.terminals.set("t1", terminal());
    d.store.setRole("lead", T1);
    d.store.enqueue(T9, { at: w.clock, from: "cli", text: "hello" });
    await moveInbox(d, T9, T1, opts());
    writeJournal(d.store.root, {
      name: "lead",
      kind: "role",
      phase: "rollback",
      from: T9,
      to: "hc",
      at: 1,
      newRef: T1,
    });

    expect(await migrate(d, { role: "lead" }, opts())).toBe(3);
    expect(refText(d.store.roles().lead!)).toBe("hc:t9");
    expect(d.store.queued(T9).map((m) => m.text)).toEqual(["hello"]);
    expect(w.hc.terminals.has("t1")).toBe(false);
    expect(readJournal(d.store.root, "lead")).toBeUndefined();
  });

  test("a loop terminal that never started is closed and the journal resets to hold", async () => {
    const { w, d, opts } = rolesWorld();
    w.hc.terminals.set("t1", shell());
    writeJournal(d.store.root, {
      name: "hourly-loop",
      kind: "role",
      phase: "opened",
      from: href("w1:p5"),
      to: "hc",
      at: 1,
      newRef: T1,
      started: false,
    });

    expect(await migrate(d, { role: "hourly-loop" }, opts())).toBe(3);
    expect(readJournal(d.store.root, "hourly-loop")?.phase).toBe("hold");
    expect(w.hc.terminals.has("t1")).toBe(false);
    expect(refText(d.store.roles()["hourly-loop"]!)).toBe("w1:p5");
  });

  test("a transient probe failure closes neither session and keeps the journal", async () => {
    const { w, d, lines, opts } = rolesWorld();
    w.hc.terminals.set("t9", terminal());
    d.store.setRole("lead", T9);
    w.hc.knobs.killError = "unavailable";
    expect(await migrate(d, { role: "lead" }, opts({ cwd: "/neutral" }))).toBe(3);
    expect(readJournal(d.store.root, "lead")?.phase).toBe("switched");

    w.hc.knobs.getError = "unavailable";
    expect(await migrate(d, { role: "lead" }, opts())).toBe(3);
    expect(lines.at(-1)).toContain("health is unknown");
    expect(w.hc.terminals.has("t9")).toBe(true);
    expect(w.hc.terminals.has("t1")).toBe(true);
    expect(readJournal(d.store.root, "lead")?.phase).toBe("switched");

    delete w.hc.knobs.getError;
    delete w.hc.knobs.killError;
    expect(await migrate(d, { role: "lead" }, opts())).toBe(0);
    expect(lines.at(-1)).toContain("MIGRATED lead hc:t9 -> hc:t1");
  });
});
