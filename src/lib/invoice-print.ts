import { PDFDocument } from 'pdf-lib'

export async function invoicePrintCopies(bytes: Uint8Array | ArrayBuffer) {
  const source = await PDFDocument.load(bytes)
  const print = await PDFDocument.create()
  const order = source.getPageIndices()
  // A single copy operation shares fonts, images and content streams across
  // copies, while still producing distinct pages in collated order.
  const pages = await print.copyPages(source, [...order, ...order, ...order])
  for (const page of pages) print.addPage(page)
  return print.save()
}

export async function printPdf3Copies(pdfBlobUrl: string) {
  const response = await fetch(pdfBlobUrl)
  if (!response.ok) throw new Error('The invoice preview is unavailable')
  const bytes = await invoicePrintCopies(await response.arrayBuffer())
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }))
  const frame = document.createElement('iframe')
  frame.hidden = true
  const cleanup = () => {
    window.clearTimeout(timeout)
    frame.remove()
    URL.revokeObjectURL(url)
  }
  // Some PDF viewers do not dispatch afterprint to the parent frame.
  const timeout = window.setTimeout(cleanup, 120_000)
  frame.onerror = cleanup
  frame.onload = () => {
    const viewer = frame.contentWindow
    if (!viewer) return cleanup()
    viewer.addEventListener('afterprint', cleanup, { once: true })
    viewer.print()
  }
  frame.src = url
  document.body.appendChild(frame)
}
