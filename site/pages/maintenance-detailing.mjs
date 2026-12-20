// Copy of moonautodetailing.com/maintenance-detailing. Words, photos and order come from site/content/; this file adds the SEO details.
import { innerPage, service } from "../inner.mjs";

export default innerPage({
  slug: "maintenance-detailing",
  path: "/maintenance-detailing",
  title: "Maintenance Detailing Plans in the Capital Region | Moon Auto Detailing",
  description: "Recurring maintenance detailing plans in Valatie and nearby areas: biweekly, monthly or quarterly interior, exterior or combined mobile service.",
  crumb: [["Maintenance Detailing", "/maintenance-detailing"]],
  schema: [service({name: "Maintenance detailing plan",path: "/maintenance-detailing",description: "Recurring mobile detailing on a biweekly, monthly or quarterly schedule. Interior, exterior or combined maintenance.",offers: [["Combined Maintenance - Biweekly",170],["Combined Maintenance - Monthly",200],["Combined Maintenance - Quarterly",240],["Interior Maintenance - Biweekly",130],["Interior Maintenance - Monthly",150],["Interior Maintenance - Quarterly",180],["Exterior Maintenance - Biweekly",70],["Exterior Maintenance - Monthly",90],["Exterior Maintenance - Quarterly",110]]})],
});
