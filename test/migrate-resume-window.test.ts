import { describe, expect, test } from "bun:test";
import { migrate } from "../src/migrate.ts";
import { refText } from "../src/refs.ts";
import { readJournal, writeJournal } from "../src/store-journal.ts";
import { href } from "./fake.ts";
import { terminal } from "./fake-hc.ts";
import { rolesWorld } from "./migrate-setup.ts";

describe("dori migrate: interruption after the switch", () => {
  test("the stored role is reconciled with the journal instead of re-verifying", async () => {
    const { w, d, lines, opts } = rolesWorld();
    w.hc.terminals.set("t1", terminal());
    d.store.setRole("lead", { runtime: "hc", id: "t1" });
    writeJournal(d.store.root, {
      name: "lead",
      kind: "role",
      phase: "opened",
      from: href("w1:p1"),
      to: "hc",
      at: 1,
      newRef: { runtime: "hc", id: "t1" },
    });
    expect(await migrate(d, { role: "lead" }, opts())).toBe(0);
    expect(lines).toEqual(["MIGRATED lead w1:p1 -> hc:t1"]);
    expect(refText(d.store.roles().lead!)).toBe("hc:t1");
    expect(w.panes.has("w1:p1")).toBe(false);
    expect(readJournal(d.store.root, "lead")).toBeUndefined();
  });

  test("a failed rollback close keeps a recoverable journal and a retry finishes it", async () => {
    const { w, d, lines, opts, state } = rolesWorld();
    state.onSleep = () => {
      const t = w.hc.terminals.get("t1");
      if (t) t.foreground = { name: "omo", argv: ["omo", "--model", "other"], pid: 1 };
    };
    w.hc.knobs.killError = "unavailable";
    expect(await migrate(d, { role: "lead" }, opts({ cwd: "/neutral", requireModel: "m:high" }))).toBe(3);
    expect(lines[0]).toContain("replacement not confirmed gone");
    expect(readJournal(d.store.root, "lead")?.phase).toBe("rollback");
    expect(w.hc.terminals.size).toBe(1);

    delete w.hc.knobs.killError;
    expect(await migrate(d, { role: "lead" }, opts())).toBe(3);
    expect(readJournal(d.store.root, "lead")).toBeUndefined();
    expect(w.hc.terminals.size).toBe(0);
    expect(refText(d.store.roles().lead!)).toBe("w1:p1");
  });
});
