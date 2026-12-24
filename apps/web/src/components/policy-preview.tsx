import { formatDateTime, m } from "@freecorps/brigade-i18n";
import { whyText } from "@freecorps/brigade-i18n/why-paged";
import {
  escalatesAt,
  previewEscalation,
  SEVERITIES,
  type EscalationPolicyRow,
  type Severity,
} from "@freecorps/brigade-schema";
import { useQuery } from "@freecorps/brigade-sync/react";
import { CalendarClockIcon } from "lucide-react";
import { useId, useState } from "react";
import { usePreferences } from "@/components/preferences";
import { Button } from "@/components/ui/button";
import { escalationText } from "@/lib/escalation";
import { queryErrorReason } from "@/lib/incidents";
import { browserTimeZone, fromLocalInput, localInput, memberLabel } from "@/lib/oncall";

type PreviewProps = Omit<Parameters<typeof previewEscalation>[3], "devices"> & {
  policy: EscalationPolicyRow;
};

export function PolicyPreview(props: PreviewProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <Button
        variant="outline"
        className="self-start"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <CalendarClockIcon aria-hidden />
        {m.preview_title()}
      </Button>
      <div id={id} hidden={!open}>
        {open ? <Preview {...props} /> : null}
      </div>
    </>
  );
}

function Preview({ policy, ...snapshot }: PreviewProps) {
  const { locale } = usePreferences();
  const devices = useQuery("devices.all", {});
  const zone = browserTimeZone();
  const [date, setDate] = useState(() => localInput(Date.now(), zone));
  const [severity, setSeverity] = useState<Severity>("sev1");
  const at = fromLocalInput(date, zone);
  const valid = at !== undefined && localInput(at, zone) === date;
  const steps =
    valid && devices.status === "ready"
      ? previewEscalation(policy, severity, at, { ...snapshot, devices: devices.rows })
      : [];
  const name = (id: string) => memberLabel(snapshot.members, id);
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-md border bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap gap-3">
        <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-xs font-medium">
          {m.preview_start({ zone })}
          <input
            type="datetime-local"
            className="field min-w-0 w-full px-2"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={!valid}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">
          {m.preview_severity()}
          <select
            className="field px-2"
            value={severity}
            onChange={(e) => setSeverity(e.target.value as Severity)}
          >
            {SEVERITIES.map((value) => (
              <option key={value} value={value}>
                {value.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-muted-foreground">{m.preview_note()}</p>
      {!escalatesAt(policy, severity) ? <p>{m.preview_once()}</p> : null}
      <div aria-live="polite">
        {!valid ? (
          <p>{m.preview_invalid()}</p>
        ) : devices.status === "error" ? (
          <p>{queryErrorReason(devices.error?.code)}</p>
        ) : devices.status !== "ready" ? (
          <p>{m.incident_page({ part: "loading" })}</p>
        ) : (
          <ol className="divide-y">
            {steps.map((step) => (
              <li key={step.round + "-" + step.level} className="flex flex-col gap-1 py-2">
                <div className="flex flex-wrap justify-between gap-x-3">
                  <strong className="font-medium">
                    {step.level === null
                      ? step.commanderFirst
                        ? m.preview_interim()
                        : m.preview_fallback()
                      : [
                          policy.repeat ? m.preview_round({ round: String(step.round + 1) }) : null,
                          escalationText("level", { level: String(step.level) }),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                  </strong>
                  <span className="text-muted-foreground tabular-nums">
                    {formatDateTime(step.at, locale, zone, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      timeZoneName: "shortOffset",
                    })}
                  </span>
                </div>
                {step.userIds.length === 0 ? (
                  <span className="text-amber-700 dark:text-amber-400">
                    {step.level === null ? m.preview_none() : m.preview_skipped()}
                  </span>
                ) : null}
                {step.userIds.map((id) => {
                  const source = step.sources.get(id);
                  return (
                    <p key={id}>
                      {[name(id), source?.schedule, source?.override ? m.preview_override() : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  );
                })}
                {step.missed.map((miss) => (
                  <p
                    key={miss.userId ?? miss.scheduleId}
                    className="text-amber-700 dark:text-amber-400"
                  >
                    {[
                      miss.schedule,
                      miss.userId ? name(miss.userId) : null,
                      whyText(`miss_${miss.reason}`),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ))}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
