import type { PendingAttachment } from './use-agent-run'

export const MAX_ATTACHMENTS = 4
const MAX_PDF_BYTES = 5 * 1024 * 1024
const MAX_IMAGE_EDGE = 1600

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('That file could not be read.'))
    reader.readAsDataURL(file)
  })
}

/**
 * Phone photos are routinely 5-12 MB, and the server caps a whole request at
 * 10 MB. Scale the long edge down to 1600 px and re-encode as JPEG — plenty
 * for a model to read a class list or a licence, at a few hundred KB.
 */
async function shrinkImage(file: File): Promise<string> {
  const source = await readAsDataUrl(file)
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('That image could not be opened.'))
    image.src = source
  })
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.width, image.height))
  if (scale === 1 && file.size < 900_000 && file.type !== 'image/gif') return source
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  const context = canvas.getContext('2d')
  if (!context) return source
  // White under transparent PNGs, which would otherwise turn black as JPEG.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

/** Throws an Error with a message fit to show the person. */
export async function readAttachment(file: File): Promise<PendingAttachment> {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) throw new Error(`${file.name} is over 5 MB. Try a smaller PDF.`)
    return { name: file.name, kind: 'pdf', dataUrl: await readAsDataUrl(file) }
  }
  if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    return { name: file.name || 'image.jpg', kind: 'image', dataUrl: await shrinkImage(file) }
  }
  throw new Error(`${file.name || 'That file'} is not an image or a PDF.`)
}
