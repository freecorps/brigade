import { createFileRoute } from "@tanstack/react-router";
import { IncidentPage, parseIncidentNumber } from "@/components/incident-detail";
import { RequireWorkspace } from "@/components/session";
import { incidentSearch } from "@/lib/incident-return";

/** One incident, by its number in the workspace: `/incidents/12` is INC-12. */
export const Route = createFileRoute("/incidents/$number")({
  component: IncidentRoute,
  staticData: { section: "incidents", heading: "page" },
  // `?why=<member id>`: why that member was or was not paged (RFC 0006 "Delivery receipts").
  validateSearch: (search: Record<string, unknown>) => incidentSearch(search.why),
});

function IncidentRoute() {
  const { number } = Route.useParams();
  const { why } = Route.useSearch();
  const parsed = parseIncidentNumber(number);
  return (
    <RequireWorkspace incident={parsed ? { number: parsed, why } : undefined}>
      <IncidentPage number={parsed} why={why} />
    </RequireWorkspace>
  );
}
