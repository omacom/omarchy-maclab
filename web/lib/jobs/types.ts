import type { Schemas } from "@/lib/labd/contract";

export type JobEvent = Schemas["JobEvent"];
export type TestSpec = Schemas["TestSpec"];
export type CompareSpec = Schemas["CompareSpec"];
export type JobSpec = Schemas["JobSpec"];
export type TestResult = Schemas["WebTestResult"];
export type KernelEvent = Schemas["KernelEvent"];
export type OMTCheck = Schemas["WebCheck"];
export type OMTResult = Schemas["OMTResult"];
export type CompareResult = Schemas["CompareResult"];
export type JobResult = Schemas["JobResult"];
export type Job = Schemas["WebJob"];
export type JobSummary = Pick<Job, "id" | "what" | "kind" | "state" | "outcome" | "maintainer" | "created" | "spec">;
export type JobActs = Schemas["JobActs"];
