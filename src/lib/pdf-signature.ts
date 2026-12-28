import sharp from 'sharp'

// Only for embedded copies of handwritten signatures, never PDF signatures,
// barcodes, form fields, or the original uploads. The largest boxes are
// 190 pt wide or 48 pt high, so keep at least 300 dpi at their printed size.
export async function pdfSignatureBytes(bytes: Buffer): Promise<Buffer> {
  try {
    const input = sharp(bytes)
    const { width, height, format } = await input.metadata()
    if (!width || !height || (width <= 800 && height <= 200)) return bytes
    if (format !== 'png' && format !== 'jpeg') return bytes
    const scaled = input.resize({ width: 800, height: 200, fit: 'inside', withoutEnlargement: true })
    return await (format === 'png' ? scaled.png() : scaled.jpeg({ quality: 92 })).toBuffer()
  } catch {
    // If sharp cannot read a particular upload, leave it to the PDF renderer.
    return bytes
  }
}

export async function pdfSignatureUrl(src: string): Promise<string> {
  const match = /^(data:image\/(?:png|jpe?g);base64,)([\s\S]+)$/i.exec(src)
  if (!match) return src
  const original = Buffer.from(match[2], 'base64')
  const scaled = await pdfSignatureBytes(original)
  return scaled === original ? src : match[1] + scaled.toString('base64')
}
