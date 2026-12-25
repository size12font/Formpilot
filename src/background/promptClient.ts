import { safetyDecision } from "../shared/safety";
import { TRANSFORMS } from "../shared/types";
import type { Availability, FieldDescriptor, MappingCandidate, TransformName } from "../shared/types";

interface LanguageModelLike {
  availability?: (options?: unknown) => Promise<Availability>;
  create?: (options?: unknown) => Promise<{
    prompt: (input: unknown, options?: unknown) => Promise<unknown>;
    destroy?: () => void;
  }>;
}

const RESPONSE_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    properties: {
      fieldId: { type: "string" },
      profileKey: { type: "string" },
      transform: { enum: TRANSFORMS },
      confidence: { type: "number" }
    },
    required: ["fieldId", "profileKey", "confidence"]
  }
};

const SYSTEM_PROMPT = [
  "You map web form fields to user profile keys.",
  "You receive JSON form fields, optional screenshot context, profile keys.",
  "Return only JSON matching schema.",
  "Use SKIP for prefilled, unknown, payment, password, OTP, or confidence below 0.5.",
  "Never invent profile keys.",
  "When one phone number is split across adjacent small boxes, map country/calling code to contact.phones[i].countryCode with phone:country-code-digits, then national boxes to phone:national-part-1, phone:national-part-2, phone:national-part-3.",
  "Visible page labels beat browser/autocomplete guesses. If visible text says Address and adjacent fields are address parts, do not map City/Locality unless visible text explicitly asks for city, town, or locality.",
  "For generic Address blocks with two address fields, first small field is usually street number, second is street; city/locality is wrong because it answers municipality, not street address."
].join(" ");

function languageModel(): LanguageModelLike | null {
  const candidate = (globalThis as { LanguageModel?: LanguageModelLike }).LanguageModel;
  return candidate ?? null;
}

type Session = Awaited<ReturnType<NonNullable<LanguageModelLike["create"]>>>;

function dispose(session: Session): void {
  try {
    session.destroy?.();
  } catch {
    // The browser may have already released the session.
  }
}

async function withDeadline<T>(task: Promise<T>, ms: number, onLate?: (value: T) => void): Promise<T | null> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => {
          if (onLate) void task.then(onLate, () => undefined);
          resolve(null);
        }, ms);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function promptAvailability(expectImage: boolean): Promise<Availability> {
  const model = languageModel();
  if (!model?.availability) return "unavailable";

  try {
    return await withDeadline(model.availability(
      expectImage ? { expectedInputs: [{ type: "image" }] } : undefined
    ), 900) ?? "unavailable";
  } catch {
    return "unavailable";
  }
}

function coerceTransform(value: unknown): TransformName {
  const text = typeof value === "string" ? value : "none";
  const allowed = new Set<string>(TRANSFORMS);
  return allowed.has(text) ? (text as TransformName) : "none";
}

function parseCandidates(
  value: unknown,
  fields: FieldDescriptor[],
  profileKeys: string[]
): MappingCandidate[] | null {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;

  const ids = new Set(fields.map((field) => field.id));
  const allowedKeys = new Set(profileKeys);
  const candidates = new Map<string, MappingCandidate>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const { fieldId, profileKey, transform, confidence } = item;
    if (!ids.has(fieldId)) continue;
    if (candidates.has(fieldId) || !allowedKeys.has(profileKey) ||
        !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      candidates.set(fieldId, { fieldId, profileKey: "SKIP", transform: "none", confidence: 0 });
      continue;
    }
    candidates.set(fieldId, { fieldId, profileKey, transform: coerceTransform(transform), confidence });
  }
  return [...candidates.values()];
}

export async function mapFieldsWithPromptApi(
  fields: FieldDescriptor[],
  profileKeys: string[],
  page: { locale: string; pageTitle: string; pageLang: string },
  screenshot?: Blob
): Promise<{ candidates: MappingCandidate[]; visionUsed: boolean } | null> {
  const model = languageModel();
  if (!model?.create) return null;
  const eligible = fields.filter((field) => safetyDecision(field).action === "allow");
  if (!eligible.length || !profileKeys.length) return null;
  if (eligible.length !== fields.length) screenshot = undefined;

  const availability = await promptAvailability(Boolean(screenshot));
  if (availability !== "available") return null;

  const payload = {
    fields: eligible.map(({ currentValue: _value, ...field }) => ({
      ...field,
      bbox: {
        x: Math.round(field.bbox.x),
        y: Math.round(field.bbox.y),
        w: Math.round(field.bbox.w),
        h: Math.round(field.bbox.h)
      },
      options: field.options
    })),
    profileKeys,
    locale: page.locale,
    pageTitle: page.pageTitle,
    pageLang: page.pageLang
  };

  let session: Session | null = null;
  try {
    session = await withDeadline(model.create({
      systemPrompt: SYSTEM_PROMPT,
      responseConstraint: RESPONSE_SCHEMA,
      ...(screenshot ? { expectedInputs: [{ type: "image" }] } : {})
    }), 2500, dispose);
    if (!session) return null;
    const input = screenshot
      ? [
          { type: "text", value: JSON.stringify(payload) },
          { type: "image", value: screenshot }
        ]
      : JSON.stringify(payload);
    const response = await withDeadline(session.prompt(input), 5000);
    const candidates = parseCandidates(response, eligible, profileKeys);
    if (!candidates) return null;
    return { candidates, visionUsed: Boolean(screenshot) };
  } catch {
    return null;
  } finally {
    if (session) dispose(session);
  }
}
