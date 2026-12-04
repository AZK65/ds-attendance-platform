/** Sub-calendar id to store on a snapshot. Empty when Teamup did not send one, so an update does not clear a value already saved. */
export function teamupSnapshotSubcalendar(ids: readonly number[] | null | undefined): { subcalendarId?: number } {
  const id = ids?.[0]
  if (typeof id !== 'number' || !Number.isFinite(id)) return {}
  return { subcalendarId: id }
}
