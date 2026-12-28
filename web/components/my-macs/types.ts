import type { Schemas } from "@/lib/labd/contract";

export type ChangedTerms = Schemas["ChangedTerms"];
export type RecordShownLine = Schemas["RecordShownLine"];
export type CardHands = Schemas["CardHands"];
export type CardReport = Schemas["CardReport"];
export type CardCommand = Schemas["CardCommand"];
export type MacJobRow = Schemas["MacJobRow"];
export type AvailabilityDay = Schemas["AvailabilityDay"];
export type AvailabilityEditor = Schemas["AvailabilityEditor"];
export type MacCard = Schemas["MacCard"];
export type LeftMac = Schemas["LeftMac"];
export type MyMacs = Schemas["MyMacs"];
export type MacOSLine = Schemas["MacOSLine"];
export type PauseBody = Schemas["PauseBody"];
export type AvailabilityBody = Schemas["AvailabilityBody"];
export type ConfirmBody = Schemas["ConfirmBody"];

// A card's acts, by the address of each under /api/my-macs/{name}/, and the
// one of a Mac's page it offers: "at-mac", POST /api/devices/{name}/macos/at-mac.
export type MyMacAct =
  | { act: "pause"; body: PauseBody }
  | { act: "resume" }
  | { act: "limit"; body: ConfirmBody }
  | { act: "remove-limit" }
  | { act: "window"; body: AvailabilityBody }
  | { act: "leave"; body: Schemas["EnrollmentBody"] & { device_id: string } }
  | { act: "delete-report"; report: string; body: ConfirmBody }
  | { act: "at-mac" };

export type MyMacsData = { mine: MyMacs; hands: Record<string, string> };
