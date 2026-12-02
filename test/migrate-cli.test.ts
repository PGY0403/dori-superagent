import { describe, expect, test } from "bun:test";
import { parse } from "../src/cli-args.ts";
import { runMigrate } from "../src/migrate-cli.ts";
import { rolesWorld } from "./migrate-setup.ts";

describe("dori migrate CLI values", () => {
  test("a placement value that looks like a flag is refused, not consumed as dry-run", async () => {
    const { w, d } = rolesWorld();
    await expect(
      runMigrate(d, parse(["migrate", "--role", "lead", "--cwd", ".", "--space", "--dry-run"])),
    ).rejects.toThrow(/looks like a flag/);
    expect(w.hc.terminals.size).toBe(0);
  });
});
