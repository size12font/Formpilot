import { fieldKey } from "../shared/signature";
import type { ActiveFillRequest, FieldDescriptor, FillPlan } from "../shared/types";

export interface StepReview {
  previous: ActiveFillRequest;
  formKey: string;
}

function question(field: FieldDescriptor): string {
  // A changed step heading or nearby instruction must not recheck a skipped
  // field. The question's own label and its provenance still matter.
  return fieldKey({ ...field, nearbyText: "", sectionHeading: null, form: undefined });
}

export function planForStep(
  { previous, formKey }: StepReview,
  fields: FieldDescriptor[],
  plan: FillPlan
): FillPlan | null {
  // Form keys include the Chrome document ID. Never switch a disappeared
  // form to another document, even when its controls have identical names.
  const form = plan.forms?.find((candidate) => candidate.key === formKey);
  const before = previous.fields.filter((field) => field.formKey === formKey);
  const instance = before[0]?.form?.instance;
  if (!form?.supportsStepReview || instance === undefined || !fields.length ||
      fields.some((field) => field.formKey !== formKey || field.form?.instance !== instance)) return null;
  const seen = new Set(before.map(question));
  const added = new Set(fields.filter((field) => !seen.has(question(field)))
    .map((field) => field.id));
  const entries = plan.entries.filter((row) => row.formKey === formKey)
    .map((row) => ({ ...row, newOnStep: added.has(row.fieldId) }))
    .sort((a, b) => Number(b.newOnStep) - Number(a.newOnStep));
  return { ...plan, entries, forms: [form], selectedFormKey: formKey };
}
