import { m } from "@freecorps/brigade-i18n";
import { useSyncExternalStore } from "react";
import type { UpdateQueue } from "@/lib/update-queue";

export function UpdateStatus({ queue }: { queue: UpdateQueue }) {
  const state = useSyncExternalStore(queue.subscribe, queue.snapshot);
  if (!state) return null;
  const problem = state === "expired" || state === "refused";
  return (
    <p
      className={"px-4 py-2 text-sm " + (problem ? "text-destructive" : "text-muted-foreground")}
      role={problem ? "alert" : "status"}
    >
      {m.web_update_state({ state })}
    </p>
  );
}
