import { z } from "zod";
import { TRANSFORMS } from "./types";
import type { FillDiagnostics, RequestFillResponse } from "./types";

const BboxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const FrameRefSchema = z.object({
  frameId: z.number(),
  documentId: z.string(),
  origin: z.string(),
  isTop: z.boolean()
});
const FormRefSchema = z.object({
  key: z.string(),
  instance: z.number().int().nonnegative().optional(),
  kind: z.enum(["form", "role-form", "fieldset", "section", "document"]),
  label: z.string().optional()
});
const LocatorSchema = z.object({
  tag: z.string(),
  formKey: z.string(),
  occurrence: z.number(),
  domId: z.string().optional(),
  name: z.string().optional(),
  type: z.string().optional()
});
const FieldRefSchema = z.object({
  frameId: z.number(),
  documentId: z.string(),
  localId: z.string(),
  formKey: z.string(),
  occurrence: z.number(),
  locator: LocatorSchema
});
const ControlKindSchema = z.enum([
  "text",
  "textarea",
  "number",
  "native-select",
  "radio-group",
  "checkbox",
  "combobox",
  "listbox",
  "contenteditable",
  "unsupported"
]);
const BlockReasonSchema = z.enum([
  "sensitive",
  "prefilled",
  "file",
  "honeypot",
  "consent",
  "marketing",
  "hidden",
  "manual-choice",
  "unsupported-control",
  "detached",
  "stale-document"
]);

const FieldDescriptorSchema = z.object({
  id: z.string(),
  frameId: z.number(),
  ref: FieldRefSchema.optional(),
  form: FormRefSchema.optional(),
  formKey: z.string().optional(),
  occurrence: z.number().optional(),
  controlKind: ControlKindSchema.optional(),
  safetySignals: z.array(z.string()).optional(),
  tag: z.string(),
  type: z.string().optional(),
  name: z.string().optional(),
  domId: z.string().optional(),
  autocomplete: z.string().optional(),
  placeholder: z.string().optional(),
  maxLength: z.number().optional(),
  minLength: z.number().optional(),
  min: z.string().optional(),
  max: z.string().optional(),
  step: z.string().optional(),
  inputMode: z.string().optional(),
  ariaRequired: z.boolean().optional(),
  required: z.boolean().optional(),
  pattern: z.string().optional(),
  label: z.string().nullable(),
  inferredLabel: z.boolean().optional(),
  nearbyText: z.string(),
  sectionHeading: z.string().nullable(),
  options: z.array(z.object({ value: z.string(), text: z.string() })).optional(),
  bbox: BboxSchema,
  currentValue: z.literal("prefilled").optional()
});

const FrameIndex = z.number().int().nonnegative();
export const FrameLayoutSchema = z.object({
  path: z.array(FrameIndex),
  visibleChildren: z.array(FrameIndex),
  hasChildren: z.boolean()
});
export const FrameExtractionSchema = z.object({
  fields: z.array(FieldDescriptorSchema),
  layout: FrameLayoutSchema.nullable(),
  url: z.string().url(),
  pageLang: z.string(),
  pageTitle: z.string()
});

const TransformSchema = z.enum(TRANSFORMS);
const FillPlanEntrySchema = z.object({
  fieldId: z.string(),
  newOnStep: z.boolean().optional(),
  savedMatch: z.boolean().optional(),
  signature: z.string().optional(),
  ref: FieldRefSchema.optional(),
  formKey: z.string().optional(),
  controlKind: ControlKindSchema.optional(),
  profileKey: z.string(),
  transform: TransformSchema,
  value: z.string(),
  confidence: z.number(),
  status: z.enum([
    "ready",
    "skipped-sensitive",
    "skipped-prefilled",
    "blocked",
    "low-confidence",
    "unresolved-option"
  ]),
  blockReason: BlockReasonSchema.optional(),
  warning: z.string().optional(),
  maxLength: z.number().optional(),
  label: z.string().nullable().optional(),
  selectedOptionValue: z.string().optional()
});
export const FillPlanSchema = z.object({
  signature: z.string(),
  createdAt: z.number(),
  visionUsed: z.boolean(),
  entries: z.array(FillPlanEntrySchema),
  forms: z.array(z.object({
    key: z.string(), label: z.string(), fieldCount: z.number(),
    supportsStepReview: z.boolean().optional(), embeddedOrigin: z.string().optional()
  })).optional(),
  selectedFormKey: z.string().optional()
});
const MappingCorrectionSchema = z.object({
  fieldId: z.string(),
  profileKey: z.string(),
  transform: TransformSchema
});
const SelectionSchema = z.object({
  fieldId: z.string(),
  enabled: z.boolean(),
  profileKey: z.string(),
  transform: TransformSchema,
  value: z.string()
});

export const MessageSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("FRAME_LAYOUT") }),
  z.object({ kind: z.literal("CHECK_FRAME"), requestId: z.string() }),
  z.object({ kind: z.literal("FRAME_READY") }),
  z.object({ kind: z.literal("EXTRACT_FRAME"), requestId: z.string(), frame: FrameRefSchema }),
  z.object({ kind: z.literal("REQUEST_FILL"), tabId: z.number().optional() }),
  z.object({ kind: z.literal("REVIEW_STEP"), requestId: z.string(), formKey: z.string() }),
  z.object({
    kind: z.literal("SHOW_PREVIEW"),
    requestId: z.string(),
    replaces: z.string().optional(),
    expiresAt: z.number(),
    plan: FillPlanSchema,
    profileFields: z.array(z.object({ key: z.string(), label: z.string() }))
  }),
  z.object({ kind: z.literal("DISMISS_PREVIEW"), requestId: z.string() }),
  z.object({
    kind: z.literal("EXECUTE_REQUEST"),
    requestId: z.string(),
    selections: z.array(SelectionSchema)
  }),
  z.object({
    kind: z.literal("EXECUTE_FRAME"),
    requestId: z.string(),
    documentId: z.string(),
    simulateTyping: z.boolean(),
    entries: z.array(FillPlanEntrySchema)
  }),
  z.object({
    kind: z.literal("SAVE_MAPPING"),
    requestId: z.string(),
    corrections: z.array(MappingCorrectionSchema)
  }),
  z.object({
    kind: z.literal("RECOMPUTE_ENTRY"),
    requestId: z.string(),
    correction: MappingCorrectionSchema
  }),
  z.object({ kind: z.literal("HIGHLIGHT_REQUEST"), requestId: z.string(), fieldId: z.string().nullable() }),
  z.object({ kind: z.literal("HIGHLIGHT_FIELD"), requestId: z.string(), fieldId: z.string().nullable() }),
  z.object({ kind: z.literal("CANCEL_REQUEST"), requestId: z.string() })
]);

export type Msg = z.infer<typeof MessageSchema>;

export function parseMessage(input: unknown): Msg | null {
  const result = MessageSchema.safeParse(input);
  return result.success ? result.data : null;
}

export function requestFillResponse(
  ok: boolean,
  message: string,
  fields?: number,
  requestId?: string,
  diagnostics?: FillDiagnostics
): RequestFillResponse {
  const response: RequestFillResponse = { ok, message };
  if (fields !== undefined) response.fields = fields;
  if (requestId !== undefined) response.requestId = requestId;
  if (diagnostics !== undefined) response.diagnostics = diagnostics;
  return response;
}
