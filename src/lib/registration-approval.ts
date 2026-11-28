export const MANUAL_APPROVAL_REASONS = {
  etransfer: 'Paid by e-transfer',
  cash: 'Paid in cash',
  other: 'Other payment arrangement',
  pay_later: 'Approve now, collect payment later',
} as const

export type ManualApprovalReason = keyof typeof MANUAL_APPROVAL_REASONS

/** Approval is not a receipt. Never change payment or invoice fields here. */
export function registrationApprovalDetails(paymentStatus: string | null, input: unknown) {
  const body = input as { manualApproval?: unknown; approvalReason?: unknown; approvalNote?: unknown } | null
  if (body?.manualApproval !== undefined && typeof body.manualApproval !== 'boolean') throw new Error('Invalid approval option.')
  if (paymentStatus === 'authorized') throw new Error('A card hold is still active. Capture or release it before approving manually.')
  if (!body?.manualApproval) {
    if (paymentStatus === 'failed' || paymentStatus === 'checkout_pending') {
      throw new Error('Online payment is not complete. Choose Approve manually for an offline payment or arrangement.')
    }
    return { manualApprovalReason: null, manualApprovalNote: null }
  }
  if (typeof body.approvalReason !== 'string' || !Object.hasOwn(MANUAL_APPROVAL_REASONS, body.approvalReason)) {
    throw new Error('Choose a reason for manual approval.')
  }
  if (body.approvalNote !== undefined && typeof body.approvalNote !== 'string') throw new Error('Approval note must be text.')
  const note = (body.approvalNote as string | undefined)?.trim() || ''
  if (note.length > 500) throw new Error('Keep the approval note under 500 characters.')
  if (body.approvalReason === 'other' && !note) throw new Error('Describe the payment arrangement.')
  return { manualApprovalReason: body.approvalReason, manualApprovalNote: note || null }
}
