import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { migrate } from "../src/migrate.ts";
import { moveBack, moveInbox } from "../src/migrate-inbox.ts";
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

  test("a replayed reverse merge restores messages exactly once", async () => {
    const { w, d, opts } = rolesWorld();
    d.store.enqueue(T9, { at: w.clock, from: "cli", text: "hello" });
    await moveInbox(d, T9, T1, opts());
    d.store.enqueue(T1, { at: w.clock, from: "cli", text: "hello" });
    writeFileSync(`${d.store.inboxPath(T9)}.forward`, "hc:t1\n");
    await moveBack(d, T9, T1, opts());
    expect(d.store.queued(T9).map((m) => m.text)).toEqual(["hello"]);
  });

  test("a loop launch that returns to the shell is rolled back to the working source", async () => {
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
      started: true,
    });

    expect(await migrate(d, { role: "hourly-loop" }, opts())).toBe(3);
    expect(readJournal(d.store.root, "hourly-loop")).toBeUndefined();
    expect(w.hc.terminals.has("t1")).toBe(false);
    expect(refText(d.store.roles()["hourly-loop"]!)).toBe("w1:p5");
  });

  test("a gone duty-loop source resets to a retryable hold and the retry comes up", async () => {
    const { w, d, lines, opts } = rolesWorld();
    w.panes.delete("w1:p4");
    writeJournal(d.store.root, {
      name: "duty-loop",
      kind: "role",
      phase: "rollback",
      from: href("w1:p4"),
      to: "hc",
      at: 1,
      newRef: T1,
      cwd: "/neutral",
    });

    expect(await migrate(d, { role: "duty-loop" }, opts())).toBe(3);
    expect(readJournal(d.store.root, "duty-loop")?.phase).toBe("hold");
    expect(await migrate(d, { role: "duty-loop" }, opts())).toBe(0);
    expect(readJournal(d.store.root, "duty-loop")).toBeUndefined();
    expect(lines.at(-1)).toContain("MIGRATED duty-loop w1:p4 -> hc:t1");
  });

  test("missing model evidence keeps both sessions instead of closing a healthy replacement", async () => {
    const { w, d, lines, opts } = rolesWorld();
    w.hc.terminals.set("t9", terminal());
    const t1 = terminal({ foreground: { name: "omo", argv: ["omo", "--model", "m"], pid: 4243 } });
    w.hc.terminals.set("t1", t1);
    d.store.setRole("lead", T1);
    writeJournal(d.store.root, {
      name: "lead",
      kind: "role",
      phase: "switched",
      from: T9,
      to: "hc",
      at: 1,
      newRef: T1,
      requireModel: "m",
    });

    t1.foreground = null;
    expect(await migrate(d, { role: "lead" }, opts())).toBe(3);
    expect(lines.at(-1)).toContain("model evidence is missing");
    expect(w.hc.terminals.has("t9")).toBe(true);
    expect(w.hc.terminals.has("t1")).toBe(true);
    expect(readJournal(d.store.root, "lead")?.phase).toBe("switched");

    t1.foreground = { name: "omo", argv: ["omo", "--model", "m"], pid: 4243 };
    expect(await migrate(d, { role: "lead" }, opts())).toBe(0);
    expect(lines.at(-1)).toContain("MIGRATED lead hc:t9 -> hc:t1");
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
