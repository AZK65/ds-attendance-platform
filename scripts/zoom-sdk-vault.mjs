// Server-side credential storage for the Zoom attendance service.
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, lstat, chmod, open, rename } from 'node:fs/promises'
import path from 'node:path'

async function secureDirectory(dir) {
  if (!path.isAbsolute(dir)) throw new Error('Vault path must be absolute')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.isSymbolicLink() || (process.getuid && info.uid !== process.getuid())) throw new Error('Unsafe vault directory')
  await chmod(dir, 0o700)
}

async function loadKey(dir, create) {
  const filename = path.join(dir, 'vault.key')
  if (create) {
    try {
      const handle = await open(filename, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
      try { await handle.writeFile(randomBytes(32)); await handle.sync() } finally { await handle.close() }
    } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  const handle = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) throw new Error('Unsafe vault key permissions')
    const key = await handle.readFile()
    if (key.length !== 32) throw new Error('Invalid vault key')
    return key
  } finally { await handle.close() }
}

export async function writeVault(dir, record) {
  if (!record?.clientId || !record?.clientSecret || !record?.refreshToken) throw new Error('Incomplete Zoom credentials')
  await secureDirectory(dir)
  const key = await loadKey(dir, true)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(record), 'utf8'), cipher.final()])
  const envelope = JSON.stringify({ version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') })
  const temp = path.join(dir, `.credentials-${randomBytes(12).toString('hex')}.tmp`)
  const handle = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
  try { await handle.writeFile(envelope); await handle.sync() } finally { await handle.close() }
  await rename(temp, path.join(dir, 'credentials.enc'))
}

export async function readVault(dir) {
  await secureDirectory(dir)
  const key = await loadKey(dir, false)
  const file = await open(path.join(dir, 'credentials.enc'), constants.O_RDONLY | constants.O_NOFOLLOW)
  let envelope
  try {
    const stat = await file.stat()
    if (!stat.isFile() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) throw new Error('Unsafe credential permissions')
    envelope = JSON.parse(await file.readFile('utf8'))
  } finally { await file.close() }
  if (envelope.version !== 1) throw new Error('Unknown vault format')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'))
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8'))
}
