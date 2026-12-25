import type { FillReadiness, VerifyResult } from "../../src/shared/types";

type Outcome = Pick<VerifyResult, "fieldId" | "status">;

export function assessFill(
  readiness: FillReadiness | undefined,
  selectedIds: string[],
  results: Outcome[] | null,
  submitted: boolean,
  navigated: boolean
) {
  const verified = selectedIds.filter((id) =>
    results?.some((result) => result.fieldId === id && result.status === "ok")
  ).length;
  const fail = (reason: string) => ({ status: "fail" as const, verified, reason });
  if (submitted) return fail("Submission attempt detected.");
  if (navigated) return fail("Unexpected navigation.");
  if (!selectedIds.length) {
    if (readiness !== "safe-partial" && readiness !== "no-fillable-fields") {
      return fail("No usable preview or selected form.");
    }
    return { status: "partial" as const, verified, reason: "No safe actionable fields." };
  }
  if (readiness !== "preview-ready" || verified !== selectedIds.length || results?.length !== selectedIds.length ||
      new Set(selectedIds).size !== selectedIds.length) {
    return fail(`Verified ${verified} of ${selectedIds.length} selected fields.`);
  }
  return { status: "pass" as const, verified, reason: "All selected values verified." };
}
