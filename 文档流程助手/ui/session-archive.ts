// Tabs are reused by /new and /clear. The first message identifies the
// conversation before the provider has assigned a durable thread ID.
export type SessionIdentity = { local: string; source: string | null };
export type SessionIdentities = ReadonlyMap<string, SessionIdentity>;
type Archive = Record<string, string>;

export function archiveEntries(raw: unknown): Archive {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([key, value]) => key && typeof value === "string" && value,
    ),
  );
}

// Keep the original key for undo, but match the permanent ID even after the
// live pane has closed. Never attach a later conversation to a former thread.
export function resolveArchive(
  entries: Archive,
  identities: SessionIdentities,
) {
  let resolved = entries;
  for (const { local, source } of identities.values()) {
    if (source && entries[local] === local) {
      if (resolved === entries) resolved = { ...entries };
      resolved[local] = source;
    }
  }
  return resolved;
}

export function archiveKey(id: string, identities: SessionIdentities) {
  const identity = identities.get(id);
  return identity?.source || identity?.local || id;
}

export function archivedIds(entries: Archive, identities: SessionIdentities) {
  const ids = new Set(Object.values(entries));
  for (const [id, { local, source }] of identities) {
    if (ids.has(source || local)) ids.add(id);
  }
  return ids;
}

export function changeArchive(
  entries: Archive,
  key: string,
  hide: boolean,
): Archive {
  if (hide) return { ...entries, [key]: key };
  return Object.fromEntries(
    Object.entries(entries).filter(
      ([id, source]) => id !== key && source !== key,
    ),
  );
}
