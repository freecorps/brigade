import { FieldGroup, Text } from "@expo/ui";
import { formatDateTime, m } from "@freecorps/brigade-i18n";
import { mutationErrorReason, queryErrorReason } from "@freecorps/brigade-i18n/incident";
import { can, formatIncidentNumber, pastSince, type FollowUpRow } from "@freecorps/brigade-schema";
import { useConnectionState, useMutation, useQuery } from "@freecorps/brigade-sync/react";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ListItem } from "@/components/list-item";
import { NativeHost } from "@/components/native-host";
import { RowChevron } from "@/components/row-chevron";
import { useMember } from "@/components/session";
import { useLocale } from "@/hooks/use-locale";
import { useTheme } from "@/hooks/use-theme";
import { currentSync } from "@/lib/sync-client";

const PAGE = 20;
const label = (text: string, date = "", reason = "", name = "") =>
  m.followup_text({ text, date, reason, name, count: "" });

export function MyTasks() {
  const { userId, role, name } = useMember();
  const { locale } = useLocale();
  const colors = useTheme();
  const [since] = useState(() => pastSince(30, Date.now()));
  const tasks = useQuery("followUps.assigned", { ownerId: userId, since });
  const change = useMutation("followUp.setStatus");
  const online = useConnectionState() === "open";
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState<string[]>([]);

  useEffect(() => {
    const restored = currentSync()?.restored;
    if (!restored) return;
    for (const entry of restored.list) {
      if (entry.name !== "followUp.setStatus") continue;
      void restored.claim(entry).then((result) => {
        if (!result.ok) setError(mutationErrorReason(result.error.code));
      });
    }
  }, []);

  const toggle = async (row: FollowUpRow) => {
    setError("");
    setSaving(ids=>[...ids,row.id]);
    const result = await change({ id: row.id, status: row.status === "done" ? "open" : "done" });
    setSaving(ids=>ids.filter(id=>id!==row.id));
    if (!result.ok)
      setError(label("change_failed", "", mutationErrorReason(result.error.code), row.title));
  };

  const pending = online ? m.incident_change_saving() : m.incident_change_queued();
  const rows = tasks.rows.slice(0, limit);
  const notice =
    tasks.status === "error"
      ? label("load_failed", "", queryErrorReason(tasks.error?.code))
      : tasks.status === "loading"
        ? label("loading")
        : tasks.pending || saving.length
          ? pending
          : !rows.some((row) => row.status === "open")
            ? label("open_empty")
            : null;

  return (
    <NativeHost style={{ flex: 1 }}>
      <FieldGroup>
        {error ? (
          <FieldGroup.Section>
            <ListItem onPress={() => setError("")} supportingText={m.dismiss()}>
              <Text textStyle={{ color: colors.destructive }}>{error}</Text>
            </ListItem>
          </FieldGroup.Section>
        ) : null}
        {notice ? (
          <FieldGroup.Section>
            <ListItem>
              <Text>{notice}</Text>
            </ListItem>
          </FieldGroup.Section>
        ) : null}
        {rows.map((row, index) => {
          const done = row.status === "done";
          const due = row.dueDate
            ? label(
                "due_on",
                formatDateTime(Date.parse(row.dueDate + "T12:00:00Z"), locale, "UTC", {
                  dateStyle: "medium",
                }),
              )
            : label("no_due");
          const incident = [formatIncidentNumber(row.incidentNumber), row.incidentTitle]
            .filter(Boolean)
            .join(" · ");
          const heading = done && rows[index - 1]?.status !== "done" ? m.tasks_recent() : undefined;
          return (
            <FieldGroup.Section key={row.id} title={heading}>
              <ListItem supportingText={name + " · " + due}>
                <Text>{row.title}</Text>
              </ListItem>
              <ListItem
                trailing={<RowChevron />}
                onPress={() =>
                  router.push({ pathname: "/incidents/by-id/[id]", params: { id: row.incidentId } })
                }
              >
                <Text numberOfLines={2}>{incident}</Text>
              </ListItem>
              {can(role, "incident:update") ? (
                <ListItem onPress={saving.includes(row.id) ? undefined : () => void toggle(row)}>
                  <Text
                    textStyle={{
                      color: saving.includes(row.id) ? colors.mutedForeground : colors.primary,
                    }}
                  >
                    {saving.includes(row.id) ? pending : done ? m.tasks_reopen() : m.tasks_done()}
                  </Text>
                </ListItem>
              ) : null}
            </FieldGroup.Section>
          );
        })}
        {rows.length < tasks.rows.length ? (
          <FieldGroup.Section>
            <ListItem onPress={() => setLimit(limit + PAGE)}>
              <Text>{m.tasks_more()}</Text>
            </ListItem>
          </FieldGroup.Section>
        ) : null}
      </FieldGroup>
    </NativeHost>
  );
}
