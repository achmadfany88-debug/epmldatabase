/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const YEAR_ONLY_REGEX = /^\d{4}$/;
const EPML_ID_YEAR_PREFIX_REGEX = /^EPML-JTM-\d{4}-/i;

export function buildExistingIdSet(ids: Iterable<string>): Set<string> {
  const set = new Set<string>();
  for (const raw of ids) {
    const clean = (raw || '').trim().toLowerCase();
    if (clean) set.add(clean);
  }
  return set;
}

export function isYearOnlyIdInput(rawId: string): boolean {
  return YEAR_ONLY_REGEX.test((rawId || '').trim());
}

/**
 * Allocates the next unused sequential Bantuan ID for a specific recipient year
 * using the official format: EPML-JTM-YYYY-NNN (e.g. EPML-JTM-2024-001).
 *
 * Scans `usedIds` so imported IDs never overlap with existing records created
 * either from earlier imports or from the manual form (random 100-999 range),
 * and immediately registers the new ID into `usedIds`.
 */
export function allocateUniqueSequentialIdForYear(
  year: number,
  usedIds: Set<string>
): string {
  const safeYear = Number.isFinite(year) && year >= 2000 && year <= 2100
    ? Math.trunc(year)
    : new Date().getFullYear();

  let seq = 1;
  while (true) {
    const candidate = `EPML-JTM-${safeYear}-${String(seq).padStart(3, '0')}`;
    const key = candidate.toLowerCase();
    if (!usedIds.has(key)) {
      usedIds.add(key);
      return candidate;
    }
    seq++;
  }
}

/**
 * Generates a unique ID for the manual Bantuan form while preserving its
 * existing EPML-JTM-YYYY-NNN (100-999) convention and guaranteeing zero
 * collision with IDs created via Excel bulk import or prior form entries.
 */
export function generateUniqueFormBantuanId(
  year: number,
  existingIds: Iterable<string>
): string {
  const safeYear = Number.isFinite(year) && year >= 2000 && year <= 2100
    ? Math.trunc(year)
    : new Date().getFullYear();
  const usedIds = buildExistingIdSet(existingIds);

  for (let attempt = 0; attempt < 200; attempt++) {
    const num = Math.floor(100 + Math.random() * 900);
    const candidate = `EPML-JTM-${safeYear}-${num}`;
    if (!usedIds.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return allocateUniqueSequentialIdForYear(safeYear, usedIds);
}

/**
 * Updates the year portion of a draft (unsaved) Bantuan ID when the user
 * changes Tahun Anggaran in the form, falling back to a unique sequential ID
 * if the swapped ID already exists in storage.
 */
export function reyearDraftBantuanId(
  currentId: string,
  newYear: number,
  existingIds: Iterable<string>
): string {
  const usedIds = buildExistingIdSet(existingIds);
  if (!currentId || !EPML_ID_YEAR_PREFIX_REGEX.test(currentId)) {
    return generateUniqueFormBantuanId(newYear, usedIds);
  }
  const swapped = currentId.replace(EPML_ID_YEAR_PREFIX_REGEX, `EPML-JTM-${newYear}-`);
  if (!usedIds.has(swapped.toLowerCase())) {
    return swapped;
  }
  return allocateUniqueSequentialIdForYear(newYear, usedIds);
}
