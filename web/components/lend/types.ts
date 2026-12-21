import type { Schemas } from "@/lib/labd/contract";

export type Terms = Schemas["TermsShown"];
export type LendAsked = Schemas["LendAsked"];
export type LendModel = Schemas["LendModel"];
export type Lend = Schemas["LendPage"];
export type LendConfirm = Schemas["LendConfirmOpened"];
export type LendCode = Schemas["LendCode"];
export type LendNeedsRequest = Schemas["LendNeedsRequest"];
export type LendApproval = Schemas["LendApproveBody"];
export type LendDone = Schemas["LendConfirmDone"];

export type CodeAnswer = Schemas["LendToConfirm"] | Schemas["LendAskFirst"] | { refused: string };
