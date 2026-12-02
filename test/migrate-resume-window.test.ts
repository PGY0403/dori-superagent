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
});
