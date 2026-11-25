// Registers the dashboard panel components of tasks 20.2 and 20.3 in the console slots of task 20.12. `Console` imports
// this module for its effect. Later panel tasks add their own `registerSlot` calls here or in a sibling module.
// `volumes` is the daily summary of task 20.10. `tickets` is the ticket list of task 20.4. `logs:RETURNED` is task 20.9.
import { registerSlot } from "../console/slots";
import { AlertsPanel } from "./AlertsPanel";
import { BillingLog } from "./BillingLog";
import { FramesTab } from "./FramesTab";
import { HydrationPanel } from "./HydrationPanel";
import { ReturnedConcretePanel } from "./ReturnedConcretePanel";
import { CountersSlot, FleetSlot, InventorySlot, MapSlot, VolumesSlot } from "./slots";
import { TicketList } from "./TicketList";
import { TonnageLog } from "./TonnageLog";

registerSlot("fleet", FleetSlot);
registerSlot("map", MapSlot);
registerSlot("logs:FRAMES", FramesTab);
registerSlot("counters", CountersSlot);

registerSlot("alerts", AlertsPanel);
registerSlot("tickets", TicketList);
registerSlot("inventory", InventorySlot);
registerSlot("volumes", VolumesSlot);
registerSlot("logs:BILLING", BillingLog);
registerSlot("logs:TONNAGE", TonnageLog);
registerSlot("logs:HYDRATION", HydrationPanel);
registerSlot("logs:RETURNED", ReturnedConcretePanel);
