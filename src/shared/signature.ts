import type { FieldDescriptor } from "./types";

export function normalizePathname(pathname: string): string {
  const normalized = pathname.replace(/\/(\d+|[0-9a-f-]{8,})(?=\/|$)/gi, "/*");
  return normalized.replace(/\/$/, "") || "/";
}

export function fieldKey(field: FieldDescriptor): string {
  // Routing ids change on every navigation. Use the local form identity, but
  // never reuse corrections from one opaque-origin document in another.
  return JSON.stringify([
    field.frameId === 0 ? "top" : "embedded",
    field.ref?.formKey ?? field.formKey ?? "document",
    field.tag,
    field.type ?? "",
    field.name ?? "",
    field.domId ?? "",
    field.autocomplete ?? "",
    field.label ?? "",
    field.placeholder ?? "",
    field.sectionHeading ?? "",
    field.form?.label ?? "",
    field.controlKind ?? "",
    field.maxLength ?? null,
    String(field.occurrence ?? field.ref?.occurrence ?? 0)
  ]);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function formSignature(url: string, fields: FieldDescriptor[]): Promise<string> {
  const parsed = new URL(url);
  const payload = JSON.stringify([
    parsed.origin,
    parsed.origin === "null" ? fields[0]?.ref?.documentId : normalizePathname(parsed.pathname),
    fields.map(fieldKey).sort()
  ]);
  return sha256Hex(payload);
}
