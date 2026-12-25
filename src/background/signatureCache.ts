import { CACHE_KEY, CACHE_KEY_V1, getLocal, getProfile, setLocal, withProfileLock } from "../shared/storage";
import { getActiveRequest } from "./requestStore";
import { fieldKey, sha256Hex } from "../shared/signature";
import { TRANSFORMS } from "../shared/types";
import type {
  CachedMapping,
  FieldDescriptor,
  FillPlanEntry,
  MappingCandidate,
  MappingCorrection,
  VerifyResult
} from "../shared/types";

const MAX_CACHE_ENTRIES = 500;

async function readCache(): Promise<CachedMapping[]> {
  const cache = (await getLocal<CachedMapping[]>(CACHE_KEY)) ?? [];
  // Older v2 records included raw page labels and document-specific keys.
  if (!Array.isArray(cache)) return [];
  return cache.filter((entry) =>
    entry?.version === 2 && Array.isArray(entry.mappings) &&
    entry.mappings.every((mapping: CachedMapping["mappings"][number]) =>
      mapping && /^[a-f0-9]{64}$/.test(mapping.fieldKey) &&
      typeof mapping.profileKey === "string" && TRANSFORMS.includes(mapping.transform)
    )
  );
}

async function writeCache(cache: CachedMapping[]): Promise<void> {
  await setLocal(
    CACHE_KEY,
    [...cache].sort((a, b) => b.lastUsed - a.lastUsed).slice(0, MAX_CACHE_ENTRIES)
  );
}

export async function discardLegacyCache(): Promise<void> {
  await withProfileLock(async () => {
    await chrome.storage.local.remove(CACHE_KEY_V1);
    await writeCache(await readCache());
  });
}

export async function getCachedMappings(
  signature: string,
  fields: FieldDescriptor[],
  automaticKeys?: string[]
): Promise<Array<MappingCandidate & { manual: boolean }> | null> {
  const cache = await readCache().catch(() => []);
  const entry = cache.find((item) => item.signature === signature);
  if (!entry) return null;

  const keys = await Promise.all(fields.map((field) => sha256Hex(fieldKey(field))));
  const byKey = new Map(entry.mappings.map((item) => [item.fieldKey, item]));
  const mappings = fields.flatMap((field, index) => {
    const mapping = byKey.get(keys[index]!);
    // A verified guess follows the current primary. A manual correction
    // intentionally names a specific record, including a secondary one.
    if (!mapping || (mapping.source !== "manual" && automaticKeys && !automaticKeys.includes(mapping.profileKey))) {
      return [];
    }
    return [{
      fieldId: field.id,
      profileKey: mapping.profileKey,
      transform: mapping.transform,
      manual: mapping.source === "manual",
      confidence: 1
    }];
  });
  return mappings.length ? mappings : null;
}

export async function saveMappings(
  signature: string,
  fields: FieldDescriptor[],
  corrections: MappingCorrection[],
  source: "verified-auto" | "manual" = "manual",
  verifiedAt?: number,
  requestId?: string
): Promise<void> {
  const mappings: CachedMapping["mappings"] = [];
  for (const correction of corrections) {
    const field = fields.find((candidate) => candidate.id === correction.fieldId);
    if (!field || correction.profileKey === "SKIP") continue;
    // Segment widths must be checked against the current number on every scan.
    if (source === "verified-auto" && correction.transform.startsWith("phone:national-part-")) continue;
    mappings.push({
      fieldKey: await sha256Hex(fieldKey(field)),
      occurrence: field.occurrence ?? field.ref?.occurrence ?? 0,
      profileKey: correction.profileKey,
      transform: correction.transform,
      source,
      ...(verifiedAt ? { verifiedAt } : {})
    });
  }
  if (!mappings.length) return;

  // Serialise the entire read/merge/write with profile deletion and other
  // saves. A preview may have been retired while its keys were being hashed.
  await withProfileLock(async () => {
    if (requestId && (!await getActiveRequest(requestId) || !await getProfile())) {
      throw new Error("Preview expired");
    }
    const now = Date.now();
    const cache = await readCache();
    const current = cache.find((entry) => entry.signature === signature);
    if (current) {
      // The hashed field key already includes the occurrence.
      const nextByKey = new Map(current.mappings.map((mapping) => [mapping.fieldKey, mapping]));
      for (const mapping of mappings) {
        if (source === "verified-auto" && nextByKey.get(mapping.fieldKey)?.source === "manual") continue;
        nextByKey.set(mapping.fieldKey, mapping);
      }
      current.mappings = [...nextByKey.values()];
      current.lastUsed = now;
      current.hitCount += 1;
    } else {
      cache.push({ version: 2, signature, mappings, hitCount: 1, lastUsed: now, createdAt: now });
    }
    await writeCache(cache);
  });
}

export async function saveVerifiedMappings(
  signature: string,
  fields: FieldDescriptor[],
  entries: FillPlanEntry[],
  results: VerifyResult[],
  requestId?: string
): Promise<void> {
  const ok = new Set(results.filter((result) => result.status === "ok").map((result) => result.fieldId));
  const corrections = entries
    .filter((entry) => ok.has(entry.fieldId) && entry.profileKey !== "SKIP")
    .map((entry) => ({
      fieldId: entry.fieldId,
      profileKey: entry.profileKey,
      transform: entry.transform
    }));
  if (corrections.length > 0) {
    await saveMappings(signature, fields, corrections, "verified-auto", Date.now(), requestId);
  }
}
