import fa from "./fa.json";

/**
 * Minimal translation lookup (constitution P7: all UI strings live in the
 * translation file, never hard-coded in components). v1 ships Persian only,
 * but lookups go through this module so more locales can be added later.
 */
type Dict = typeof fa;

const dict: Dict = fa;

export function t(path: string): string {
  const parts = path.split(".");
  let node: unknown = dict;
  for (const part of parts) {
    if (node && typeof node === "object" && part in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return path; // Missing key: surface the key itself so gaps are visible in UI/tests.
    }
  }
  return typeof node === "string" ? node : path;
}

export default fa;
