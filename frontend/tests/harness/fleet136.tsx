import { createRoot } from "react-dom/client";
import FleetPage from "../../src/FleetPage";
import "../../src/styles.css";
const query = new URLSearchParams(location.search);
const capabilities = Object.fromEntries(
  [
    "fleet_view",
    "fleet_use",
    "fleet_vehicles",
    "fleet_view_issues",
    "fleet_resolve_issues",
    "fleet_maintenance",
    "fleet_manage",
    "fleet_reports",
    "fleet_costs",
    "fleet_edit_issues",
  ].map((key) => [key, key !== "fleet_edit_issues" || query.has("edit")]),
);
createRoot(document.getElementById("root")!).render(
  <FleetPage
    user={{ id: 1, role: "admin", capabilities, read_only: false } as any}
  />,
);
