export type SyncRules = {
  includeWhen?: Record<string, unknown>;
  excludeWhen?: Record<string, unknown>;
};

/**
 * Same product rules as supabase-sync: includeWhen is AND, excludeWhen skips on any match.
 * Host mutations should call this before scheduling index/delete so unpublished rows never leave Convex.
 */
export function shouldSync(
  record: Record<string, unknown>,
  rules?: SyncRules,
): boolean {
  if (rules?.includeWhen) {
    for (const [key, val] of Object.entries(rules.includeWhen)) {
      if (record[key] !== val) return false;
    }
  }
  if (rules?.excludeWhen) {
    for (const [key, val] of Object.entries(rules.excludeWhen)) {
      if (record[key] === val) return false;
    }
  }
  return true;
}
