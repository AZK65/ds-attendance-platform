/** Options for sending attachments without marking the chat as read. */
export function mediaSendOptions(mimetype: string, caption?: string) {
  return {
    caption: caption?.trim() || undefined,
    sendMediaAsDocument: !/^(image|video|audio)\//i.test(mimetype),
    sendSeen: false,
  }
}

/** A missing result must not be recorded as a successfully sent attachment. */
export function requireMediaSendResult(result: unknown): void {
  if (!result) {
    throw new Error('WhatsApp did not confirm the attachment. Check the chat before trying again.')
  }
}
