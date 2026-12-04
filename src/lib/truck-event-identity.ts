/** Phone and student name stored on a Teamup truck event. Same rules as the class numbering. */
export function truckEventIdentity(event: { notes?: string | null; title?: string | null }) {
  const notes = (event.notes || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
  const phone = (notes.match(/Phone:\s*([+\d ().-]+)/i)?.[1] || '').replace(/\D/g, '').slice(-10)
  const studentName = notes.match(/Student:\s*([^\n]+)/i)?.[1]?.trim() || (event.title || '').split(/\s+-\s+/)[1]?.trim() || ''
  return { phone, studentName }
}
