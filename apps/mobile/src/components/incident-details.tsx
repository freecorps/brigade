import { useState } from "react";
import type { MutationOutcome } from "@freecorps/brigade-sync";
import type { useChoiceSheet } from "@/components/choice-sheet";
import { RowText } from "@/components/row-text";
import { useTheme } from "@/hooks/use-theme";
import { m } from "@freecorps/brigade-i18n";
import { fieldText, mutationErrorReason } from "@freecorps/brigade-i18n/incident";
import {
  liveValue,
  missingFields,
  type CustomFieldRow,
  type FieldValue,
  type IncidentRow,
} from "@freecorps/brigade-schema";
import { useMutation, useQuery, useConnectionState } from "@freecorps/brigade-sync/react";
import { FieldGroup, Text, TextInput, useNativeState } from "@expo/ui";
import { ListItem } from "@/components/list-item";

const text = (part: Parameters<typeof m.catalog_text>[0]["text"]) =>
  m.catalog_text({ text: part, name: "", reason: "" });

/** A field's value as it reads, or null when it holds nothing (or only options taken out). */
function valueText(field: CustomFieldRow, value: FieldValue | undefined): string | null {
  const live = liveValue(field, value);
  if (live === null) return null;
  if (field.kind !== "single_select" && field.kind !== "multi_select") return fieldText(live);
  const ids = Array.isArray(live) ? live : [live];
  return fieldText(
    null,
    ids.map((id) => field.options.find((option) => option.id === id)?.label ?? ""),
  );
}

function toggle(values: string[], id: string) {
  return values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
}

type Draft = { field: CustomFieldRow; expected: FieldValue | null };

/** Keep the exact value the responder saw until they submit, even as the subscription changes. */
export function useIncidentDetails(
  row: IncidentRow,
  editable: boolean,
  choose: ReturnType<typeof useChoiceSheet>["choose"],
) {
  const types = useQuery("incidentTypes.all", {});
  const services = useQuery("services.all", {});
  const fields = useQuery("customFields.all", {});
  const setServices = useMutation("incident.setServices");
  const setType = useMutation("incident.setType");
  const setField = useMutation("incident.setField");
  const online = useConnectionState() === "open";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const input = useNativeState("");
  const colors = useTheme();
  if (types.status !== "ready" || services.status !== "ready" || fields.status !== "ready")
    return null;
  const { id } = row;
  const typeId = row.typeId ?? null;
  const selected = row.serviceIds ?? [];
  if (
    !typeId &&
    !selected.length &&
    !types.rows.length &&
    !services.rows.length &&
    !fields.rows.length
  )
    return null;
  const type = types.rows.find((one) => one.id === typeId);
  const missing = new Set(missingFields(row, types.rows, fields.rows).map((field) => field.id));
  const named = selected.map(
    (key) => services.rows.find((service) => service.id === key)?.name ?? text("deleted_service"),
  );
  const save = async (name: string, outcome: Promise<MutationOutcome>) => {
    setBusy(true);
    setError("");
    const result = await outcome;
    setBusy(false);
    if (result.ok) setDraft(null);
    else
      setError(
        m.catalog_text({
          text: "change_failed",
          name,
          reason: mutationErrorReason(result.error.code),
        }),
      );
  };
  const editType = () =>
    choose(
      text("type_label"),
      [
        ...(typeId ? [{ label: text("no_type"), value: null }] : []),
        ...types.rows
          .filter((one) => one.id !== typeId)
          .map((one) => ({ label: one.name, value: one.id })),
      ],
      (value) => void save(text("type_label"), setType({ id, typeId: value, expected: typeId })),
    );
  const editServices = () => {
    const live = selected.filter((key) => services.rows.some((one) => one.id === key));
    const choices = services.rows.map((one) => ({
      label: (live.includes(one.id) ? "− " : "+ ") + one.name,
      value: toggle(live, one.id),
    }));
    if (selected.length) choices.push({ label: m.catalog_action({ action: "clear" }), value: [] });
    choose(
      text("services_label"),
      choices,
      (serviceIds) =>
        void save(text("services_label"), setServices({ id, serviceIds, expected: selected })),
    );
  };
  const submit = ({ field, expected }: Draft, value: FieldValue | null) =>
    void save(field.name, setField({ id, fieldId: field.id, value, expected }));
  const editField = (field: CustomFieldRow) => {
    const expected = liveValue(field, row.fields?.[field.id]);
    const target = { field, expected };
    if (field.kind === "single_select" || field.kind === "multi_select") {
      const many = field.kind === "multi_select";
      const current = Array.isArray(expected) ? expected : [];
      const choices = field.options
        .filter((option) => option.id !== expected)
        .map((option) => {
          const next = toggle(current, option.id);
          const prefix = many ? (current.includes(option.id) ? "− " : "+ ") : "";
          return {
            label: prefix + option.label,
            value: many ? (next.length ? next : null) : option.id,
          };
        });
      if (expected !== null && !many)
        choices.push({ label: m.catalog_action({ action: "clear" }), value: null });
      const valid = choices.filter(
        (choice) => choice.value !== null || !type?.requiredFields.includes(field.id),
      );
      if (valid.length) choose(field.name, valid, (value) => submit(target, value));
      return;
    }
    input.value = String(expected ?? "");
    setDraft(target);
  };
  const saveDraft = (target: Draft) => {
    const raw = input.value.trim();
    const value =
      raw === "" ? null : target.field.kind === "number" ? Number(raw.replace(",", ".")) : raw;
    if (typeof value === "number" && !Number.isFinite(value)) {
      setError(mutationErrorReason("invalid_args"));
      return;
    }
    submit(target, value);
  };
  const detail = (key: string, label: string, value: string, action?: () => void) => {
    const onPress = editable && !busy && !draft ? action : undefined;
    return (
      <ListItem
        key={key}
        supportingText={value}
        onPress={onPress}
        trailing={
          onPress ? (
            <RowText color={colors.primary}>{m.catalog_action({ action: "edit" })}</RowText>
          ) : undefined
        }
      >
        <Text>{label}</Text>
      </ListItem>
    );
  };
  return (
    <FieldGroup.Section key="details" title={text("details_title")}>
      {detail(
        "type",
        text("type_label"),
        typeId ? (type?.name ?? text("deleted_type")) : text("no_type"),
        typeId || types.rows.length ? editType : undefined,
      )}
      {detail(
        "services",
        text("services_label"),
        named.length ? named.join(", ") : text("no_services"),
        selected.length || services.rows.length ? editServices : undefined,
      )}
      {fields.rows.map((field) =>
        detail(
          field.id,
          field.name,
          valueText(field, row.fields?.[field.id]) ??
            text(missing.has(field.id) ? "required" : "not_set"),
          () => editField(field),
        ),
      )}
      {draft && editable && !busy ? (
        <TextInput
          key={draft.field.id}
          value={input}
          placeholder={draft.field.name}
          autoFocus
          autoCapitalize="none"
        />
      ) : null}
      {draft && editable && !busy ? (
        <ListItem onPress={() => saveDraft(draft)} supportingText={draft.field.name}>
          <Text textStyle={{ color: colors.primary }}>{m.catalog_action({ action: "save" })}</Text>
        </ListItem>
      ) : null}
      {draft && editable && !busy ? (
        <ListItem
          onPress={() => {
            setDraft(null);
            setError("");
          }}
        >
          <Text>{m.declare_cancel()}</Text>
        </ListItem>
      ) : null}
      {busy ? (
        <ListItem>
          <Text>{online ? m.incident_change_saving() : m.incident_change_queued()}</Text>
        </ListItem>
      ) : null}
      {error ? (
        <ListItem onPress={() => setError("")} supportingText={m.dismiss()}>
          <Text textStyle={{ color: colors.destructive }}>{error}</Text>
        </ListItem>
      ) : null}
    </FieldGroup.Section>
  );
}
