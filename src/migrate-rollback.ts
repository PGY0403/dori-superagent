import type { Deps } from "./harness.ts";
import type { MigrateOpts, Subject } from "./migrate-capture.ts";
import { closeForRollback } from "./migrate-swap.ts";
import { Refusal } from "./refusal.ts";
import { refText } from "./refs.ts";
import type { SessionRef } from "./runtime/types.ts";
import { lockMigration, type MigrateJournal, readJournal, removeJournal } from "./store-journal.ts";

/** A rollback journal means cleanup is still owed even after the source lane closed. */
export const hasRollback = (d: Deps, key: string): boolean => readJournal(d.store.root, key)?.phase === "rollback";

export const rollbackLaneKeys = (d: Deps): string[] =>
  d.store
    .lanes()
    .filter((l) => hasRollback(d, l.key))
    .map((l) => l.key);

/** Finish an interrupted rollback: close the replacement and remove the journal only once it is confirmed gone. */
export async function cleanupRollback(
  d: Deps,
  name: string,
  from: SessionRef,
  j: MigrateJournal | undefined,
  opts: MigrateOpts,
  subject: (opts: MigrateOpts) => Subject,
): Promise<number | undefined> {
  if (j?.phase !== "rollback") return undefined;
  if (opts.dryRun) {
    opts.log(`PLAN ${name} ${refText(from)} -> ${opts.to} (resume at rollback)`);
    return 0;
  }
  if (j.newRef === undefined) throw new Refusal(`rollback journal of ${name} has no replacement`);
  const release = lockMigration(d.store.root, name, d.now());
  if (!release) throw new Refusal(`another dori migrate of ${name} is running`);
  try {
    if (!(await closeForRollback(d, j.newRef))) {
      opts.log(`MIGRATE_ROLLBACK ${name} ${refText(j.newRef)} cleanup failed; retry again`);
      return 3;
    }
    removeJournal(d.store.root, name);
    subject(opts).setHold(false);
    opts.log(`MIGRATE_ROLLBACK ${name} ${refText(j.newRef)} cleaned up`);
    return 3;
  } finally {
    release();
  }
}
