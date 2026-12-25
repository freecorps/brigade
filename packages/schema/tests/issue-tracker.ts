// Adapter for the follow-up experiment only. The optional Fossil run uses an empty, private test repository.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Ticket = { id: string; source: string; title: string; status: string; reminderAt: string };

export function issueTracker() {
  const fossil = process.env.BRIGADE_TEST_FOSSIL;
  const directory = fossil ? mkdtempSync(join(tmpdir(), "brigade-issues-")) : null;
  const repo = directory ? join(directory, "test.fossil") : "";
  const memory = new Map<string, Ticket>();
  if (fossil) execFileSync(fossil, ["init", repo], { stdio: "ignore" });
  const ticket = (...args: string[]) =>
    execFileSync(fossil!, ["ticket", ...args, "-R", repo], { encoding: "utf8" });

  function list(): Ticket[] {
    if (!fossil) return [...memory.values()];
    // Report 0 includes all tickets. The synthetic fields use single lines without tabs.
    const [header, ...rows] = ticket("show", "0").trimEnd().split("\n");
    const columns = header.split("\t");
    return rows.map((line) => {
      const row = line.split("\t");
      const field = (name: string) => row[columns.indexOf(name)];
      return {
        id: field("tkt_uuid"),
        source: field("subsystem"),
        title: field("title"),
        status: field("status"),
        reminderAt: field("comment"),
      };
    });
  }
  return {
    list,
    upsert(source: string, title: string, status: string, reminderAt: string) {
      const existing = list().find((row) => row.source === source);
      if (!fossil) {
        const id = existing?.id ?? String(memory.size + 1);
        memory.set(id, { id, source, title, status, reminderAt });
        return id;
      }
      if (!existing) {
        ticket("add", "subsystem", source, "title", title, "status", status, "comment", reminderAt);
      } else if (existing.title !== title || existing.status !== status) {
        ticket("set", existing.id, "title", title, "status", status);
      }
      return list().find((row) => row.source === source)!.id;
    },
    close() {
      if (directory) rmSync(directory, { recursive: true, force: true });
    },
  };
}
