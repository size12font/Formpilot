import { fieldKey, sha256Hex } from "../shared/signature";
import type { ActiveFillRequest, FieldDescriptor, FillPlan } from "../shared/types";

export interface StepReview {
  previous: ActiveFillRequest;
  formKey: string;
}

function question(field: FieldDescriptor): Promise<string> {
  // Surrounding text and the order of unnamed inputs can change between
  // steps. Leave indistinguishable repeats unchecked for manual review.
  return sha256Hex(fieldKey({
    ...field, nearbyText: "", sectionHeading: null, form: undefined, occurrence: 0
  }));
}

export async function planForStep(
  { previous, formKey }: StepReview,
  fields: FieldDescriptor[],
  plan: FillPlan
): Promise<Pick<ActiveFillRequest, "plan" | "reviewedQuestions"> | null> {
  // Form keys include the Chrome document ID. Never switch a disappeared
  // form to another document, even when its controls have identical names.
  const form = plan.forms?.find((candidate) => candidate.key === formKey);
  const before = previous.fields.filter((field) => field.formKey === formKey);
  const instance = before[0]?.form?.instance;
  if (!form?.supportsStepReview || instance === undefined || !fields.length ||
      fields.some((field) => field.formKey !== formKey || field.form?.instance !== instance)) return null;
  // A skipped question can disappear for a step and return later.
  const seen = new Set(previous.reviewedQuestions ?? await Promise.all(before.map(question)));
  const current = await Promise.all(fields.map(question));
  const added = new Set(fields.filter((_, index) => !seen.has(current[index]!))
    .map((field) => field.id));
  const entries = plan.entries.filter((row) => row.formKey === formKey)
    .map((row) => ({ ...row, newOnStep: added.has(row.fieldId) }))
    .sort((a, b) => Number(b.newOnStep) - Number(a.newOnStep));
  return {
    plan: { ...plan, entries, forms: [form], selectedFormKey: formKey },
    reviewedQuestions: [...new Set([...seen, ...current])]
  };
}
