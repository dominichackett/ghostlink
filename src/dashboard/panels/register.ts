// Registers the dashboard panel components of task 20.2 in the console slots of task 20.12. `Console` imports this
// module for its effect. Later panel tasks add their own `registerSlot` calls here or in a sibling module.
import { registerSlot } from "../console/slots";
import { FramesTab } from "./FramesTab";
import { CountersSlot, FleetSlot, MapSlot } from "./slots";

registerSlot("fleet", FleetSlot);
registerSlot("map", MapSlot);
registerSlot("logs:FRAMES", FramesTab);
registerSlot("counters", CountersSlot);
