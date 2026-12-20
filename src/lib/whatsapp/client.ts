import path from 'path'
import { createHash } from 'crypto'
import { lookupWhatsAppNumber } from './number-check'
import { WhatsAppSessionBackup } from './session-backup'
import { isValidWhatsAppQr } from './qr-payload'
import { prisma } from '@/lib/db'
import { handleInboundMessage, pauseForAdminReply, logAdminMessage, logBotSendSuccess, logBotSendFailure } from '@/lib/bot/handle-message'
import { capturePaperExamMedia, findActivePaperExamGroupForSender, hasActivePaperExamSession } from '@/lib/paper-exam'
import { mediaSendOptions, requireMediaSendResult } from '@/lib/whatsapp/media-send'
import {
  ingestGroupMembershipNotice,
  noticeEventId,
  type GroupMembershipNotice,
} from '@/lib/whatsapp/group-join-sync'

// Set of (JID + '|' + text) pairs the bot just sent. Populated by
// sendBotReply immediately before sendMessage runs, drained by the
// message_create handler when the outbound event fires. Entries auto-expire
// after BOT_OUTBOUND_TTL_MS so a message_create that never arrives doesn't
// leak memory or cause the *next* admin manual with identical text to be
// mistaken for a bot send.
//
// Keyed by full JID (not phone digits) so bot outbounds to '<lid>@lid'
// contacts don't get misclassified as admin manuals (which would auto-pause
// the bot on itself every time it replied to a Linked-ID contact).
const globalForBotEvents = globalThis as unknown as {
  whatsappBotOutboundKeys?: Map<string, number>
  whatsappSeenEventIds?: Map<string, number>
}
const botOutboundKeys = globalForBotEvents.whatsappBotOutboundKeys ?? new Map<string, number>()
globalForBotEvents.whatsappBotOutboundKeys = botOutboundKeys
const BOT_OUTBOUND_TTL_MS = 30_000
function botOutboundKey(jid: string, text: string): string {
  // WhatsApp may report the same contact as @lid on the inbound and @c.us
  // on message_create. Match on the stable id portion plus body so our own
  // reply can never be mistaken for a manual admin message because only the
  // suffix changed.
  return `${jid.split('@')[0]?.trim()}|${text.trim().slice(0, 200)}`
}
function markBotOutbound(jid: string, text: string): void {
  botOutboundKeys.set(botOutboundKey(jid, text), Date.now())
  // Opportunistic sweep of stale entries — no timers needed.
  const cutoff = Date.now() - BOT_OUTBOUND_TTL_MS
  for (const [k, ts] of botOutboundKeys) if (ts < cutoff) botOutboundKeys.delete(k)
}
function consumeBotOutbound(jid: string, text: string): boolean {
  const key = botOutboundKey(jid, text)
  // Do not delete on first consumption. whatsapp-web.js can emit the same
  // message_create event twice; keeping the marker until its short TTL makes
  // both copies recognizable as bot-originated.
  return botOutboundKeys.has(key)
}
function unmarkBotOutbound(jid: string, text: string): void {
  botOutboundKeys.delete(botOutboundKey(jid, text))
}

// WhatsApp Web occasionally emits identical events twice (same message id).
// Without this guard one inbound generated two LLM calls/replies, while two
// message_create copies produced duplicate transcript rows and self-pauses.
const seenWaEvents = globalForBotEvents.whatsappSeenEventIds ?? new Map<string, number>()
globalForBotEvents.whatsappSeenEventIds = seenWaEvents
const WA_EVENT_DEDUPE_TTL_MS = 5 * 60_000
function isDuplicateWaEvent(scope: 'inbound' | 'outbound' | 'group', id?: string): boolean {
  if (!id) return false
  const key = `${scope}:${id}`
  const now = Date.now()
  const seenAt = seenWaEvents.get(key)
  if (seenAt && now - seenAt < WA_EVENT_DEDUPE_TTL_MS) return true
  seenWaEvents.set(key, now)
  if (seenWaEvents.size > 2000) {
    const cutoff = now - WA_EVENT_DEDUPE_TTL_MS
    for (const [eventKey, ts] of seenWaEvents) if (ts < cutoff) seenWaEvents.delete(eventKey)
  }
  return false
}

// WhatsApp Business sends its configured greeting/away text as a normal
// fromMe message. It is automated—not a staff takeover—so it must not pause
// the AI conversation. These are the two account messages seen in production.
function isWhatsAppBusinessAutoReply(body: string): boolean {
  const normalized = body.replace(/\s+/g, ' ').trim().toLowerCase()
  return normalized.startsWith('thank you for contacting qazi driving school!') ||
    normalized.startsWith("thank you for your message. we’re unavailable right now") ||
    normalized.startsWith("thank you for your message. we're unavailable right now")
}

// Types
interface WaEvent { ts: string; event: string; detail?: string }

interface WhatsAppState {
  client: unknown | null
  qr: string | null
  isConnected: boolean
  isConnecting: boolean
  groupsCache: GroupInfo[]
  lastGroupSync: number
  events?: WaEvent[]
  connectStartedAt?: number
  lastQrAt?: number
  lastConnectAttempt?: number
  lastReadyAt?: number
  zombieStrikes?: number
  intentionalDisconnect?: boolean
  reconnecting?: boolean
  generation?: number
  authenticatedAt?: number
  lastError?: string | null
  command?: Promise<void> | null
  lastCommandAt?: number
  lastBackupAt?: number
  backupAccount?: string
}

// Errors that mean the Chromium frame is dead OR WhatsApp Web self-updated
// and broke the whatsapp-web.js Store injection. Both require a full
// reconnect (fresh HTML reload) — a plain retry against the same broken
// page just fails again. "getChat"/"reading '...'" is the fork-drift
// signature (window.Store.<X> went undefined after a WA web update).
function isDeadFrameError(msg: string): boolean {
  return (
    msg.includes('detached') ||
    msg.includes('Target closed') ||
    msg.includes('Execution context was destroyed') ||
    msg.includes('Protocol error') ||
    msg.includes('context was destroyed') ||
    msg.includes('getChat') ||
    /Cannot read propert(y|ies) of undefined/.test(msg)
  )
}

// Ring buffer of recent lifecycle events (disconnect reasons, crashes,
// reconnects) so "why did WhatsApp drop" is answerable from the browser via
// /api/whatsapp/diagnostics without SSH into the server.
function logWaEvent(event: string, detail?: string) {
  const s = globalForWhatsApp.whatsappState
  if (!s) return
  if (!s.events) s.events = []
  s.events.unshift({ ts: new Date().toISOString(), event, detail })
  if (s.events.length > 60) s.events.length = 60
  console.log(`[WA-EVENT] ${event}${detail ? ': ' + detail : ''}`)
}

export function getWaEvents(): WaEvent[] {
  return globalForWhatsApp.whatsappState?.events || []
}

export interface GroupInfo {
  id: string
  name: string
  participantCount: number
  moduleNumber?: number | null
  lastMessageDate?: Date | null
  lastMessagePreview?: string | null
}

export interface ParticipantInfo {
  id: string
  phone: string
  name: string | null
  pushName: string | null
  isAdmin: boolean
  isSuperAdmin: boolean
}

// Use global to persist state across module reloads in development
const globalForWhatsApp = globalThis as unknown as {
  whatsappState: WhatsAppState | undefined
  whatsappInviteLinks?: Map<string, string>
  whatsappInviteLoader?: Promise<void> | null
}

// Group links remain valid until an admin explicitly resets them. Keeping
// them globally avoids reopening WhatsApp's group-info UI for every student.
const whatsappInviteLinks = globalForWhatsApp.whatsappInviteLinks ?? new Map<string, string>()
globalForWhatsApp.whatsappInviteLinks = whatsappInviteLinks

const state: WhatsAppState = globalForWhatsApp.whatsappState ?? {
  client: null,
  qr: null,
  isConnected: false,
  isConnecting: false,
  groupsCache: [],
  lastGroupSync: 0,
  events: []
}

// Shared within this Node process, including Next.js module reloads.
// This is NOT shared across processes: run one app replica for this profile.
globalForWhatsApp.whatsappState = state

const AUTH_FOLDER = path.join(process.cwd(), '.wwebjs-auth')
const WEB_CACHE_FOLDER = path.join(process.cwd(), '.wwebjs_cache')
const sessionBackups = new WhatsAppSessionBackup(AUTH_FOLDER, path.join(process.cwd(), 'data', 'whatsapp-session-backups'))
let backupInProgress = false

async function saveSessionBackup(consistency: 'live' | 'closed') {
  if (backupInProgress || !state.backupAccount) return
  backupInProgress = true
  try {
    const saved = await sessionBackups.capture(state.backupAccount, consistency)
    if (saved) { state.lastBackupAt = Date.parse(saved); logWaEvent('session_backup_saved', consistency) }
  } catch (error) { logWaEvent('session_backup_failed', error instanceof Error ? error.message : 'Backup failed') }
  finally { backupInProgress = false }
}

export async function getSessionBackupStatus() { return sessionBackups.status() }

export async function getWhatsAppQrCode(): Promise<string | null> {
  if (state.isConnected || state.authenticatedAt) return null
  const client = state.client as { pupPage?: { evaluate: <T>(code: string) => Promise<T> } } | null
  if (!client?.pupPage) return null
  try {
    // WhatsApp changed RegistrationUtils.DEVICE_PLATFORM. The installed fork
    // constructs a QR ending in `undefined`; the real web page has the correct
    // full payload. Use that authoritative payload, not guessed platform values.
    const qr = await Promise.race([
      client.pupPage.evaluate<unknown>(`document.querySelector('[data-ref]')?.getAttribute('data-ref') || null`),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 3000)),
    ])
    if (state.client !== client || state.isConnected || state.authenticatedAt) return null
    if (!isValidWhatsAppQr(qr)) { state.qr = null; return null }
    if (state.qr !== qr) { state.qr = qr; state.lastQrAt = Date.now() }
    return qr
  } catch { return null }
}

/** Accept one recovery action at a time; QR polling must not wait for initialize(). */
export function requestWhatsAppConnection(action: 'connect' | 'refresh' | 'reconnect' | 'restore') {
  if (state.command || state.reconnecting || Date.now() - (state.lastCommandAt || 0) < 5000) return
  if (state.isConnected && action !== 'reconnect') return
  // Don't interrupt a scan that is already syncing the linked device.
  if (state.authenticatedAt && Date.now() - state.authenticatedAt < 120000 && action === 'refresh') return
  state.lastCommandAt = Date.now()
  state.lastError = null
  state.command = (async () => {
    if (action === 'refresh' && state.qr && state.client) {
      const client = state.client as { pupPage?: { evaluate: <T>(code: string) => Promise<T> } }
      const previousQrAt = state.lastQrAt
      state.qr = null
      // Use the existing WhatsApp ref-change listener: don't log out or wipe
      // credentials just to ask for the next QR challenge.
      const refreshed = await Promise.race([
        client.pupPage?.evaluate<boolean>(`(() => {
          const cmd = window.AuthStore?.Cmd || window.Store?.Cmd;
          if (typeof cmd?.refreshQR !== 'function') return false;
          cmd.refreshQR(); return true;
        })()`) ?? Promise.resolve(false),
        new Promise<boolean>(resolve => setTimeout(() => resolve(false), 10000)),
      ]).catch(() => false)
      if (refreshed) {
        for (let attempt = 0; attempt < 20; attempt++) {
          if (state.isConnected || state.authenticatedAt || state.lastQrAt !== previousQrAt) return
          await new Promise(resolve => setTimeout(resolve, 250))
        }
      }
      if (state.isConnected || state.authenticatedAt) return
      // Broken refresh hook: reopen the browser with the SAME saved profile.
      await resetWhatsAppState()
    } else if (action === 'reconnect' || action === 'restore' || action === 'refresh') {
      await resetWhatsAppState()
    }
    if (action === 'restore') {
      const restored = await sessionBackups.restore()
      logWaEvent('session_backup_restored', restored)
    }
    void connectWhatsApp().catch(() => { /* connect stores a visible failure state */ })
  })().catch((error) => {
    state.lastError = error instanceof Error ? error.message : 'Could not reconnect WhatsApp.'
    state.isConnecting = false
    logWaEvent('recovery_failed', state.lastError)
  }).finally(() => { state.command = null })
}
const CACHE_TTL = 60000 // 1 minute cache
const CHAT_CACHE_TTL = 30000 // 30 second cache for inbox chats

// Inbox types
export interface ChatInfo {
  id: string
  name: string
  isGroup: boolean
  lastMessage: {
    body: string
    timestamp: number
    fromMe: boolean
  } | null
  unreadCount: number
  timestamp: number
}

export interface ChatMessage {
  id: string
  body: string
  timestamp: number
  fromMe: boolean
  senderName: string | null
  type: string
  hasMedia: boolean
  mimetype?: string | null
  filename?: string | null
  isAiReply?: boolean
  isReminder?: boolean
  systemKind?: 'reminder' | 'scheduled' | 'updated' | 'cancelled'
}

export interface InboxMessageMedia {
  data: string
  mimetype: string
  filename?: string
  filesize?: number
}

const INBOX_MEDIA_TYPES = new Set(['image', 'video', 'audio', 'ptt', 'document', 'sticker'])

const globalForInboxMedia = globalThis as unknown as {
  whatsappInboxMediaFallbacks?: Map<string, InboxMessageMedia>
  whatsappInboxMediaCache?: Map<string, InboxMessageMedia>
}
const inboxMediaFallbacks = globalForInboxMedia.whatsappInboxMediaFallbacks ?? new Map<string, InboxMessageMedia>()
const inboxMediaCache = globalForInboxMedia.whatsappInboxMediaCache ?? new Map<string, InboxMessageMedia>()
globalForInboxMedia.whatsappInboxMediaFallbacks = inboxMediaFallbacks
globalForInboxMedia.whatsappInboxMediaCache = inboxMediaCache

function isInboxMediaType(type: string | null | undefined): boolean {
  return INBOX_MEDIA_TYPES.has(String(type || '').toLowerCase())
}

function encodedMediaMimetype(body: string, type: string, declared?: string | null): string {
  if (declared) return declared
  const compact = body.replace(/\s/g, '')
  if (compact.startsWith('/9j/')) return 'image/jpeg'
  if (compact.startsWith('iVBOR')) return 'image/png'
  if (compact.startsWith('R0lGOD')) return 'image/gif'
  if (compact.startsWith('UklGR')) return 'image/webp'
  if (compact.startsWith('JVBER')) return 'application/pdf'
  if (type === 'video') return 'video/mp4'
  if (type === 'audio' || type === 'ptt') return 'audio/ogg'
  return 'application/octet-stream'
}

function looksLikeEncodedMedia(body: string, type: string, hasMedia: boolean): boolean {
  if (!hasMedia || type === 'chat') return false
  const compact = body.replace(/\s/g, '')
  if (compact.length < 512) return false
  if (!/^[A-Za-z0-9+/=]+$/.test(compact)) return false

  // Common JPEG, PNG, GIF, WEBP, PDF, MP4 and audio base64 prefixes. The
  // generic long-base64 fallback covers media formats WhatsApp adds later.
  return /^(\/9j\/|iVBOR|R0lGOD|UklGR|JVBER|AAAA.{0,16}Z0eX|SUQz)/.test(compact) || compact.length > 2_000
}

function inboxMessageBody(body: string | null | undefined, type: string, hasMedia: boolean): string {
  const value = String(body || '')
  if (looksLikeEncodedMedia(value, type, hasMedia)) return ''
  return value || (hasMedia ? '' : (type !== 'chat' ? `[${type}]` : ''))
}

// Inbox chat cache
let chatsCache: ChatInfo[] = []
let lastChatSync = 0

// Single-flight + cooldown for the group-details sweep. The sweep runs
// searchMessages + fetchMessages against EVERY group — dozens of heavy
// page.evaluate calls. Every load of the groups page fires it in the
// background, so without this, refreshes stack concurrent sweeps until the
// WA page dies ("Execution context was destroyed").
let detailsSweepInFlight: Promise<GroupInfo[]> | null = null
let lastDetailsSweep = 0
const DETAILS_SWEEP_COOLDOWN = 5 * 60_000 // 5 minutes

export function getWhatsAppState() {
  return {
    qr: state.qr,
    isConnected: state.isConnected,
    isConnecting: state.isConnecting || !!state.command,
    authenticatedAt: state.authenticatedAt || null,
    qrGeneratedAt: state.lastQrAt || null,
    lastError: state.lastError || null,
    lastBackupAt: state.lastBackupAt || null,
  }
}

export async function resetWhatsAppState(): Promise<void> {
  state.generation = (state.generation || 0) + 1
  state.intentionalDisconnect = true
  const wasConnected = state.isConnected
  // Never launch a replacement Chromium while the previous one is still
  // closing over the same LocalAuth profile.
  await destroyClientHard()
  if (wasConnected) await saveSessionBackup('closed')
  state.qr = null
  state.isConnected = false
  state.isConnecting = false
  state.groupsCache = []
  state.lastGroupSync = 0
  state.authenticatedAt = undefined
}

// Delete the cached WhatsApp Web bundle (.wwebjs_cache). Safe — it holds no
// auth data, only the downloaded web app version, and a stale one is a common
// cause of "Execution context was destroyed" reload loops during initialize.
async function clearWebCache(): Promise<void> {
  try {
    const fs = await import('fs')
    fs.rmSync(WEB_CACHE_FOLDER, { recursive: true, force: true })
    logWaEvent('web_cache_cleared', 'deleted .wwebjs_cache')
  } catch (e) {
    console.log('[clearWebCache] Failed:', e)
  }
}

// Destroy the client and make absolutely sure its Chromium process is dead.
// client.destroy() can hang or fail when the page is wedged mid-navigation;
// an orphaned Chromium then eats memory and fights the next launch for the
// profile lock, so after destroy we SIGKILL the browser process directly.
type DestroyableWhatsAppClient = {
    destroy: () => Promise<void>
    pupBrowser?: { process: () => { kill: (sig: string) => boolean } | null } | null
}

async function destroyClientInstance(client: DestroyableWhatsAppClient | null): Promise<void> {
  if (!client) return
  // Capture the OS process before client.destroy(). Puppeteer clears or
  // disconnects pupBrowser during destroy, so asking for process() afterward
  // can return null even when Chromium is still alive. That orphan keeps the
  // LocalAuth profile locked and every replacement browser then times out.
  const browserProcess = client.pupBrowser?.process() || null
  try {
    await Promise.race([
      client.destroy(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('destroy timed out after 15s')), 15000)),
    ])
    console.log('[destroyClientHard] Client destroyed')
  } catch (e) {
    console.log('[destroyClientHard] destroy failed/hung:', e)
  }
  try {
    browserProcess?.kill('SIGKILL')
  } catch {
    // process already gone
  }
}

async function destroyClientHard(): Promise<void> {
  const client = state.client as DestroyableWhatsAppClient | null
  // Relinquish ownership before destroy() emits page-close/disconnect events.
  state.client = null
  await destroyClientInstance(client)
}

// Docker calls this before replacing the container. Closing Chromium cleanly
// flushes WhatsApp's IndexedDB/Local Storage to the persistent auth volume so
// the next container can restore the linked device without another QR scan.
export async function shutdownWhatsApp(): Promise<void> {
  const wasConnected = state.isConnected
  state.generation = (state.generation || 0) + 1
  state.intentionalDisconnect = true
  state.isConnected = false
  state.isConnecting = false
  state.qr = null
  await destroyClientHard()
  await sessionBackups.settled()
  if (wasConnected) await saveSessionBackup('closed')
}

// Full factory reset: kill the client, wipe the saved session + web cache.
// Recovers the "QR -> connecting -> disconnected" loop caused by a Chrome
// profile written by a different Chromium build (profiles don't downgrade)
// or by corrupted session data. Requires re-scanning the QR afterwards.
export async function hardResetWhatsApp(): Promise<void> {
  logWaEvent('hard_reset', 'archiving session — QR re-scan required')
  state.generation = (state.generation || 0) + 1
  state.intentionalDisconnect = true // hold the watchdog off while we wipe
  await destroyClientHard()
  state.qr = null
  state.isConnected = false
  state.isConnecting = false
  state.groupsCache = []
  state.lastGroupSync = 0
  try {
    const fs = await import('fs')
    const active = path.join(AUTH_FOLDER, 'session')
    if (fs.existsSync(active)) fs.renameSync(active, path.join(AUTH_FOLDER, `previous-reset-${Date.now()}`))
  } catch (e) {
    console.log('[hardReset] Failed to remove auth folder:', e)
  }
  await clearWebCache()
  state.intentionalDisconnect = false
}

// ── Watchdog ────────────────────────────────────────────────────
// Recovers from every known way the connection wedges:
//  - isConnecting stuck forever (initialize hung in a navigation loop)
//  - browser silently dead while isConnected is still true (OOM kill)
//  - a failed connect that nothing ever retried (e.g. crash at boot)
const globalForWatchdog = globalThis as unknown as { waWatchdog?: ReturnType<typeof setInterval> }

const STUCK_CONNECT_MS = 5 * 60_000 // connecting with no fresh QR for 5 min = wedged
const RETRY_INTERVAL_MS = 60_000
const ZOMBIE_SETTLE_MS = 2 * 60_000 // don't zombie-check until Store has had time to populate
const ZOMBIE_STRIKES_TO_RECONNECT = 2 // two consecutive bad checks (~2 min) before tearing down

// Deep health probe. A "zombie" connection is one where the Chromium page is
// alive (so evaluate('1') succeeds) but WhatsApp Web self-updated and broke
// the injected Store — every getChats/getGroupParticipants then throws
// "reading 'getChat'" and the app looks connected while doing nothing.
// Returns 'ok' | 'zombie' | 'dead' | 'unknown'.
async function probeConnectionHealth(): Promise<'ok' | 'zombie' | 'dead' | 'unknown'> {
  const client = state.client as { pupPage?: { evaluate: <T>(fn: string) => Promise<T> } } | null
  if (!client?.pupPage) return 'unknown'
  try {
    const storeOk = await Promise.race([
      client.pupPage.evaluate<boolean>(`
        (() => {
          try {
            const S = window.Store;
            if (!S || !S.Chat) return false;
            // Same access paths the ready handler / getChats rely on
            return !!(S.Chat.getModelsArray || S.Chat.models || S.Chat._models);
          } catch { return false; }
        })()
      `),
      new Promise<boolean>((_, reject) => setTimeout(() => reject(new Error('probe timed out')), 12000)),
    ])
    return storeOk ? 'ok' : 'zombie'
  } catch (e) {
    // Page itself is unreachable (detached/crashed), not just Store-broken
    return isDeadFrameError(String(e)) ? 'dead' : 'unknown'
  }
}

function startWatchdog() {
  if (globalForWatchdog.waWatchdog) return
  globalForWatchdog.waWatchdog = setInterval(async () => {
    try {
      if (state.intentionalDisconnect || state.command || state.reconnecting) return

      if (state.isConnected && state.client) {
        const health = await probeConnectionHealth()

        if (health === 'dead') {
          logWaEvent('watchdog_dead_page', 'page unreachable')
          state.isConnected = false
          state.zombieStrikes = 0
          await fullReconnect()
          return
        }

        // Zombie = page alive but WhatsApp Store broken (WA web self-updated).
        // Only judge after the Store has had time to settle post-ready, and
        // require consecutive strikes so a transient blip can't cause churn.
        if (health === 'zombie') {
          const settled = Date.now() - (state.lastReadyAt || 0) > ZOMBIE_SETTLE_MS
          if (!settled) return
          state.zombieStrikes = (state.zombieStrikes || 0) + 1
          logWaEvent('watchdog_zombie', `Store broken (getChat-class) — strike ${state.zombieStrikes}/${ZOMBIE_STRIKES_TO_RECONNECT}`)
          if (state.zombieStrikes >= ZOMBIE_STRIKES_TO_RECONNECT) {
            state.isConnected = false
            state.zombieStrikes = 0
            await fullReconnect()
          }
          return
        }

        // Healthy (or couldn't probe this tick) — clear any accumulated strikes
        if (health === 'ok') {
          state.zombieStrikes = 0
          if (Date.now() - (state.lastReadyAt || 0) > 120_000 && Date.now() - (state.lastBackupAt || 0) > 15 * 60_000) void saveSessionBackup('live')
        }
        return
      }

      if (state.isConnecting) {
        // Waiting for a QR scan is fine (each fresh QR refreshes lastQrAt);
        // a connect that's produced nothing for 5 minutes is wedged.
        const lastSign = Math.max(state.connectStartedAt || 0, state.lastQrAt || 0)
        if (lastSign && Date.now() - lastSign > STUCK_CONNECT_MS) {
          logWaEvent('watchdog_stuck_connect', `no progress for ${Math.round((Date.now() - lastSign) / 1000)}s — tearing down and retrying`)
          state.isConnecting = false
          await destroyClientHard()
          connectWhatsApp().catch(err => console.error('[watchdog] Reconnect after stuck connect failed:', err))
        }
        return
      }

      // Not connected, not connecting — retry (covers failed launches at boot)
      if (Date.now() - (state.lastConnectAttempt || 0) > RETRY_INTERVAL_MS) {
        logWaEvent('watchdog_retry_connect')
        connectWhatsApp().catch(err => console.error('[watchdog] Retry connect failed:', err))
      }
    } catch (err) {
      console.error('[watchdog] Error:', err)
    }
  }, 60_000)
}

// Full reconnect - completely destroys and recreates the client
// Used when frame detachment or other unrecoverable errors occur.
// Guarded so a burst of failing sends (e.g. mid-broadcast) can't fire several
// concurrent teardowns and pile up Chromium relaunches, which on a small box
// OOMs and keeps WhatsApp down.
async function fullReconnect(): Promise<void> {
  const s = state as WhatsAppState & { reconnecting?: boolean }
  if (s.reconnecting || state.intentionalDisconnect || state.command) {
    console.log('[fullReconnect] already in progress — skipping duplicate')
    return
  }
  s.reconnecting = true
  state.generation = (state.generation || 0) + 1
  try {
  console.log('[fullReconnect] Starting full reconnect...')
  logWaEvent('full_reconnect', 'destroying + recreating Chromium client')

  // Mark as disconnected
  state.isConnected = false
  state.isConnecting = false

  // Destroy existing client completely (and SIGKILL Chromium if destroy hangs)
  await destroyClientHard()

  // Clear cache
  state.groupsCache = []
  state.lastGroupSync = 0
  state.qr = null

  // Wait before reconnecting
  console.log('[fullReconnect] Waiting 5s before reconnecting...')
  await new Promise(resolve => setTimeout(resolve, 5000))

  // Reconnect
  if (!state.isConnected && !state.isConnecting) {
    console.log('[fullReconnect] Initiating new connection...')
    try {
      void connectWhatsApp().catch(err => console.error('[fullReconnect] Reconnection failed:', err))
    } catch (err) {
      console.error('[fullReconnect] Reconnection failed:', err)
    }
  }
  } finally {
    s.reconnecting = false
  }
}

const MEMBERSHIP_LOOKUP_TIMEOUT_MS = 4_000

type WaMembershipClient = {
  getContactLidAndPhone?: (ids: string[]) => Promise<Array<{ lid?: string; pn?: string }>>
  getContactById?: (id: string) => Promise<{ number?: string; name?: string; pushname?: string }>
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('lookup timed out')), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// Resolve a single joiner. A phone JID needs no WhatsApp call. A LID gets one
// mapping, then at most one contact lookup — never a group participant list.
async function syncMembershipNotice(
  client: unknown,
  kind: 'join' | 'leave',
  notification: GroupMembershipNotice,
): Promise<void> {
  const eventId = noticeEventId(notification)
  if (eventId && isDuplicateWaEvent('group', `${kind}:${eventId}`)) {
    console.log(`[group_${kind}] Ignored duplicate ${eventId}`)
    return
  }
  const wa = client as WaMembershipClient
  const outcome = await ingestGroupMembershipNotice(kind, notification, {
    mapLidToPhone: async (lid) => {
      if (!wa.getContactLidAndPhone) return null
      const mappings = await withTimeout(wa.getContactLidAndPhone([lid]), MEMBERSHIP_LOOKUP_TIMEOUT_MS)
      return mappings?.[0]?.pn || null
    },
    lookupContact: async (jid) => {
      if (!wa.getContactById) return null
      const contact = await withTimeout(wa.getContactById(jid), MEMBERSHIP_LOOKUP_TIMEOUT_MS)
      return {
        number: contact?.number || null,
        name: contact?.name || null,
        pushname: contact?.pushname || null,
      }
    },
  })
  if (kind === 'join') {
    console.log(`[group_join] Saved ${outcome.joiners.length} joiner(s) for ${notification.chatId} without refetching the group`)
  } else if (outcome.removed > 0) {
    console.log(`[group_leave] Removed ${outcome.removed} member row(s) for ${notification.chatId}`)
  }
}

export async function connectWhatsApp(): Promise<void> {
  if (state.isConnecting || state.isConnected) {
    return
  }

  // Claim ownership before the first await; concurrent requests must not launch
  // two Chromium instances using the same saved session.
  state.isConnecting = true
  state.intentionalDisconnect = false
  state.lastError = null
  state.authenticatedAt = undefined
  const generation = (state.generation || 0) + 1
  state.generation = generation
  state.connectStartedAt = Date.now()
  state.lastConnectAttempt = Date.now()
  startWatchdog()

  try {
  // Never overwrite a client merely because one of its event handlers
  // temporarily flipped the connection flags. Doing so loses our only
  // reference to that Chromium process, leaving it alive on the same
  // LocalAuth profile while a second browser starts. That overlap causes
  // profile-lock contention, hundreds of Chrome threads, and permanent CDP
  // timeouts until the whole container is restarted.
  if (state.client) {
    logWaEvent('stale_client_before_connect', 'destroying existing Chromium before replacement')
    await destroyClientHard()
  }
  if (state.generation !== generation) return

  // A lost/empty profile can recover from the latest intact snapshot. A revoked
  // device is intentionally excluded and needs a fresh phone scan.
  const fsPromises = await import('node:fs/promises')
  const hasProfile = await fsPromises.access(path.join(AUTH_FOLDER, 'session', 'Default', 'IndexedDB')).then(() => true, () => false)
  if (!hasProfile) {
    const backup = await sessionBackups.status().catch(() => ({ count: 0, revoked: false }))
    if (backup.count && !backup.revoked) {
      await sessionBackups.restore().then(at => logWaEvent('session_backup_restored', at)).catch(error => logWaEvent('session_restore_failed', String(error)))
    }
  }
  if (state.generation !== generation) return

  state.isConnecting = true
  state.qr = null
  state.intentionalDisconnect = false
  state.connectStartedAt = Date.now()
  state.lastConnectAttempt = Date.now()
  startWatchdog()

  // Clean up stale Chromium lock files that prevent restart
  try {
    const fs = await import('fs')
    const owner = await fs.promises.readlink(path.join(AUTH_FOLDER, 'session', 'SingletonLock')).catch(() => '')
    const ownerPid = Number(owner.match(/-(\d+)$/)?.[1])
    if (ownerPid) {
      let alive = false
      try { process.kill(ownerPid, 0); alive = true } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') alive = true
      }
      if (alive) throw new Error('Another browser still owns the WhatsApp session. Refusing to remove its lock.')
    }
    const lockFiles = [
      path.join(AUTH_FOLDER, 'session', 'Default', 'SingletonLock'),
      path.join(AUTH_FOLDER, 'session', 'Default', 'SingletonCookie'),
      path.join(AUTH_FOLDER, 'session', 'Default', 'SingletonSocket'),
      path.join(AUTH_FOLDER, 'session', 'SingletonLock'),
      path.join(AUTH_FOLDER, 'session', 'SingletonCookie'),
      path.join(AUTH_FOLDER, 'session', 'SingletonSocket'),
    ]
    for (const lockFile of lockFiles) {
      try {
        fs.unlinkSync(lockFile)
        console.log(`[WhatsApp] Removed stale lock: ${lockFile}`)
      } catch {
        // File doesn't exist, that's fine
      }
    }
  } catch (error) {
    throw error
  }

    // Dynamic import of whatsapp-web.js
    const { Client, LocalAuth } = await import('whatsapp-web.js')
    if (state.generation !== generation) return

    // Preserve backups when WhatsApp revokes credentials, but never reuse them
    // after a confirmed logout. LocalAuth itself may delete the active profile.
    const authStrategy = new LocalAuth({ dataPath: AUTH_FOLDER })
    const logout = authStrategy.logout.bind(authStrategy)
    authStrategy.logout = async () => {
      if (state.generation !== generation) return
      await sessionBackups.revoke()
      if (state.generation !== generation) return
      await logout()
    }

    const client = new Client({
      authStrategy,
      // Pin WhatsApp Web HTML to a version this fork of whatsapp-web.js is
      // known to work with. WhatsApp Web auto-updates and breaks fork
      // compatibility roughly every couple of months — symptom is errors
      // like "Cannot read properties of undefined (reading 'getChat')"
      // or no QR ever rendering. Override the version via WA_WEB_VERSION
      // env var (e.g. "2.3000.1015901307") if this one stops working.
      webVersionCache: {
        type: 'remote',
        remotePath:
          `https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/${process.env.WA_WEB_VERSION || '2.3000.1047447330-alpha'}.html`,
      },
      puppeteer: {
        // Use chrome-headless-shell ('shell') rather than full Chrome's new
        // headless mode. New headless launches a separate child target that
        // Puppeteer must auto-attach to; in this locked-down Docker container
        // that child dies on launch and every connect fails with
        // "Protocol error (Target.setAutoAttach): Target closed". The shell
        // binary is a single headless process with no child target, so it
        // starts cleanly. The Dockerfile installs it via
        // `npx puppeteer browsers install chrome-headless-shell`.
        // Set WA_HEADLESS=new to switch back to full Chrome's new headless
        // without a code change (e.g. if WhatsApp stops accepting the shell).
        headless: process.env.WA_HEADLESS === 'new' ? true : 'shell',
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        timeout: 60000,
        // protocolTimeout is separate from launch timeout: it's how long
        // Puppeteer waits for any CDP call to respond. Default is 30 s,
        // which the wwebjs sync workaround (Runtime.callFunctionOn on a
        // just-restored session) blows past on slow first loads, dying
        // with "Runtime.callFunctionOn timed out" and cascading
        // 'Target closed' errors because the tab is torn down. 3 min gives
        // WA Web enough head-room for the initial handshake without
        // masking a real hang for long.
        protocolTimeout: 180_000,
        // Set WA_CHROME_DEBUG=1 to pipe Chrome's stdout/stderr into the
        // container logs. When a launch fails this reveals the real reason
        // (e.g. a missing shared library) instead of the opaque "Target closed".
        dumpio: process.env.WA_CHROME_DEBUG === '1',
        // Chrome flags chosen for headless Docker + WhatsApp Web specifically.
        // --single-process and --no-zygote were removed: they make Chromium
        // silently crash before reaching the QR page on current Chromium
        // builds, which produced "connect succeeds but no QR ever appears"
        // after a fresh container/auth wipe.
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-software-rasterizer',
          '--no-first-run',
        ]
      }
    })

    state.client = client

    const isCurrentClient = () => state.client === client

    client.on('qr', (qr: string) => {
      if (!isCurrentClient()) return
      console.log('QR code received')
      state.qr = isValidWhatsAppQr(qr) ? qr : null
      state.authenticatedAt = undefined
      state.lastQrAt = Date.now()
      logWaEvent('qr_available', isValidWhatsAppQr(qr) ? 'needs scan' : 'using the native WhatsApp page QR')
      void getWhatsAppQrCode()
    })

    // whatsapp-web.js can emit 'ready'/'authenticated' many times for one
    // connection (seen 7-8x in production). The state flips are harmless to
    // repeat, but the heavy post-ready work (60s Store.Chat poll + group
    // sync) must run once — 7 concurrent copies inside one Chromium page is
    // exactly the load that kills it ("Execution context was destroyed").
    let readyWorkStarted = false
    let authWorkaroundStarted = false

    client.on('ready', async () => {
      if (!isCurrentClient()) return
      console.log('WhatsApp client is ready!')
      state.isConnected = true
      state.isConnecting = false
      state.qr = null
      state.lastReadyAt = Date.now()
      state.zombieStrikes = 0
      state.lastError = null
      state.backupAccount = client.info?.wid?._serialized
      await sessionBackups.linked().catch(error => logWaEvent('session_backup_failed', String(error)))
      if (readyWorkStarted) return
      readyWorkStarted = true
      logWaEvent('ready', 'connected')

      // Short settling pause; the Store.Chat poll below is what actually
      // waits for WhatsApp Web to be usable. Was 10s hardcoded for the
      // Jan 2026 update workaround, but the poll handles real readiness.
      await new Promise(resolve => setTimeout(resolve, 2000))

      // Wait for Store.Chat to be populated before syncing
      const typedClientForSync = client as { pupPage?: { evaluate: <T>(fn: string) => Promise<T> } }
      if (typedClientForSync.pupPage) {
        console.log('[ready] Waiting for Store.Chat to be populated...')
        try {
          const chatCount = await typedClientForSync.pupPage.evaluate<number>(`
            (async () => {
              const maxWait = 60000; // Wait up to 60 seconds
              const start = Date.now();

              while (Date.now() - start < maxWait) {
                if (window.Store && window.Store.Chat) {
                  let chats = [];
                  if (window.Store.Chat.getModelsArray) {
                    chats = window.Store.Chat.getModelsArray();
                  } else if (window.Store.Chat.models) {
                    chats = Array.from(window.Store.Chat.models.values());
                  } else if (window.Store.Chat._models) {
                    chats = window.Store.Chat._models;
                  }

                  if (chats.length > 0) {
                    console.log('[ready] Store.Chat has ' + chats.length + ' chats after ' + (Date.now() - start) + 'ms');
                    return chats.length;
                  }
                }
                await new Promise(r => setTimeout(r, 1000));
              }
              console.log('[ready] Timeout waiting for chats');
              return 0;
            })()
          `)
          console.log(`[ready] Store.Chat reports ${chatCount} chats`)
        } catch (e) {
          console.log('[ready] Failed to check Store.Chat:', e)
          // If we can't access pupPage here, the frame might already be detached
          const errStr = String(e)
          if (isDeadFrameError(errStr)) {
            console.log('[ready] Frame already detached, triggering full reconnect...')
            await fullReconnect()
            return
          }
        }
      }

      // Sync groups in background with retry
      const syncWithRetry = async (attempt = 1, maxAttempts = 5) => {
        try {
          console.log(`[syncWithRetry] Starting attempt ${attempt}/${maxAttempts}...`)
          await syncGroups()
          console.log(`[syncWithRetry] Attempt ${attempt} completed, found ${state.groupsCache.length} groups`)
          if (state.groupsCache.length === 0 && attempt < maxAttempts) {
            const delay = Math.min(5000 * attempt, 30000) // Exponential backoff, max 30s
            console.log(`[syncWithRetry] No groups found on attempt ${attempt}, retrying in ${delay/1000}s...`)
            await new Promise(resolve => setTimeout(resolve, delay))
            return syncWithRetry(attempt + 1, maxAttempts)
          }
        } catch (err) {
          console.error(`[syncWithRetry] Error on attempt ${attempt}:`, err)
          const errStr = String(err)
          // Dead frame or broken Store — full reconnect instead of retry
          if (isDeadFrameError(errStr)) {
            console.log('[syncWithRetry] Dead frame / broken Store, triggering full reconnect...')
            await fullReconnect()
            return
          }
          if (attempt < maxAttempts) {
            const delay = Math.min(5000 * attempt, 30000)
            await new Promise(resolve => setTimeout(resolve, delay))
            return syncWithRetry(attempt + 1, maxAttempts)
          }
        }
      }
      syncWithRetry().catch(err => console.error('[syncWithRetry] All attempts failed:', err))
    })

    // One person joined or left. Write that row only — do not call
    // getGroupParticipants, which re-fetches the whole roster.
    client.on('group_join', (notification: GroupMembershipNotice) => {
      if (!isCurrentClient()) return
      console.log(`[group_join] Someone joined group ${notification.chatId}`)
      void syncMembershipNotice(client, 'join', notification).catch((error) => {
        console.error('[group_join] incremental sync failed:', error)
      })
    })

    client.on('group_leave', (notification: GroupMembershipNotice) => {
      if (!isCurrentClient()) return
      console.log(`[group_leave] Someone left group ${notification.chatId}`)
      void syncMembershipNotice(client, 'leave', notification).catch((error) => {
        console.error('[group_leave] incremental sync failed:', error)
      })
    })

    client.on('group_update', (notification: { chatId: string }) => {
      console.log(`[group_update] Group ${notification.chatId} was updated`)
    })

    // ── Bot: inbound message from a contact ──────────────────────
    // whatsapp-web.js 'message' fires only for inbound (fromMe: false)
    // and never for groups when we're not the sender. That's exactly the
    // set we want the bot to see. Group chats are excluded so the bot
    // never joins class-group threads.
    type IncomingMsg = {
      body: string
      from: string        // e.g. '15145551234@c.us' or '...@g.us' for groups
      author?: string     // actual sender for an inbound group message
      id?: { _serialized?: string; id?: string }
      timestamp?: number
      isStatus?: boolean
      hasMedia?: boolean
      type?: string       // 'chat' | 'image' | 'sticker' | 'audio' | ...
      _data?: {
        notifyName?: string
        t?: number
        id?: { _serialized?: string; id?: string }
        author?: { _serialized?: string } | string
      }
      getContact?: () => Promise<{ number?: string; pushname?: string; name?: string }>
      downloadMedia?: () => Promise<{
        data: string
        mimetype: string
        filename?: string
        filesize?: number
      } | undefined>
    }
    client.on('message', async (msg: IncomingMsg) => {
      try {
        if (!isCurrentClient()) return
        // Paper Exam Mode is the one group-message workflow we listen to.
        // It never replies in the group; it only persists student images/PDFs
        // while an admin-opened collection session is active.
        if (msg.from?.endsWith('@g.us')) {
          if (!msg.hasMedia || !msg.downloadMedia) return
          if (!await hasActivePaperExamSession(msg.from)) return

          const rawAuthor = msg.author || (
            typeof msg._data?.author === 'string'
              ? msg._data.author
              : msg._data?.author?._serialized
          ) || ''
          if (!rawAuthor) {
            console.warn(`[PaperExam] Ignored media in ${msg.from}: WhatsApp omitted the sender`)
            return
          }

          let senderPhone = rawAuthor.split('@')[0]?.replace(/\D/g, '') || ''
          let senderName = msg._data?.notifyName || null
          if (rawAuthor.endsWith('@lid')) {
            try {
              const mappings = await (client as unknown as {
                getContactLidAndPhone: (ids: string[]) => Promise<Array<{ lid: string; pn: string }>>
              }).getContactLidAndPhone([rawAuthor])
              const mapped = mappings[0]?.pn?.split('@')[0]?.replace(/\D/g, '')
              if (mapped) senderPhone = mapped
            } catch (error) {
              console.warn('[PaperExam] Could not resolve sender LID:', error)
            }
          }
          if (msg.getContact) {
            try {
              const contact = await msg.getContact()
              const contactPhone = contact.number?.replace(/\D/g, '')
              if (contactPhone && contactPhone.length >= 10 && contactPhone.length <= 15) senderPhone = contactPhone
              senderName = senderName || contact.pushname || contact.name || null
            } catch { /* keep the author-derived identity */ }
          }

          const media = await Promise.race([
            msg.downloadMedia(),
            new Promise<undefined>((_, reject) =>
              setTimeout(() => reject(new Error('WhatsApp exam image download timed out')), 20_000)
            ),
          ])
          if (!media?.data || !media.mimetype) {
            console.warn(`[PaperExam] WhatsApp returned no media for ${msg.from}`)
            return
          }
          const rawMessageId = msg.id?._serialized || msg._data?.id?._serialized || msg.id?.id || msg._data?.id?.id
          const messageId = rawMessageId || createHash('sha256')
            .update(`${msg.from}|${rawAuthor}|${msg.timestamp || msg._data?.t || Date.now()}|${media.data.slice(0, 256)}`)
            .digest('hex')

          const capture = await capturePaperExamMedia({
            groupId: msg.from,
            senderJid: rawAuthor,
            senderPhone,
            senderName,
            messageId,
            media,
          })
          if (capture.captured) {
            const { schedulePaperExamGrading } = await import('@/lib/paper-exam-grading')
            schedulePaperExamGrading(capture.submissionId)
          }
          return
        }
        if (msg.isStatus) return
        const rawEventId = msg.id?._serialized || msg._data?.id?._serialized || msg.id?.id || msg._data?.id?.id
        const rawTimestamp = msg.timestamp || msg._data?.t
        // The installed WhatsApp Web build currently delivers some inbound
        // messages twice without a stable serialized ID. Fingerprint the
        // sender + WhatsApp timestamp + exact body so both copies converge on
        // one key. The 5-second fallback bucket is only used when WA omits its
        // timestamp too.
        const messageMoment = rawTimestamp
          ? (rawTimestamp > 1_000_000_000_000 ? Math.floor(rawTimestamp / 1000) : rawTimestamp)
          : Math.floor(Date.now() / 5000) * 5
        const inboundKey = `inbound:${createHash('sha256')
          .update(`${msg.from || ''}|${messageMoment}|${(msg.body || '').trim()}`)
          .digest('hex')}`

        if (
          (rawEventId && isDuplicateWaEvent('inbound', rawEventId)) ||
          isDuplicateWaEvent('inbound', inboundKey)
        ) {
          console.log(`[bot] Ignored duplicate inbound ${rawEventId || inboundKey}`)
          return
        }

        const fromJid = msg.from
        if (!fromJid) return
        let phone = fromJid.split('@')[0]?.replace(/\D/g, '')
        if (!phone) return

        // Modern WhatsApp privacy mode sends a Linked ID (@lid), not the
        // student's phone. Resolve it through WhatsApp before matching any
        // private student profile or calendar data.
        let resolvedName = msg._data?.notifyName
        if (fromJid.endsWith('@lid')) {
          try {
            const mappings = await (client as unknown as {
              getContactLidAndPhone: (ids: string[]) => Promise<Array<{ lid: string; pn: string }>>
            }).getContactLidAndPhone([fromJid])
            const mapped = mappings[0]?.pn?.split('@')[0]?.replace(/\D/g, '')
            if (mapped && mapped.length >= 10) phone = mapped
          } catch (err) {
            console.warn('[bot] Could not resolve LID through mapping:', err)
          }
          if ((phone.length > 15 || phone === fromJid.split('@')[0]) && msg.getContact) {
            try {
              const contact = await msg.getContact()
              const contactPhone = contact.number?.replace(/\D/g, '')
              if (contactPhone && contactPhone.length >= 10 && contactPhone.length <= 15) phone = contactPhone
              resolvedName = resolvedName || contact.pushname || contact.name
            } catch { /* keep the LID; no student context will be exposed */ }
          }
        }

        // Students submit paper exams privately to the school's WhatsApp
        // number. Match the sender to the newest active Exam Mode among their
        // groups, then store the attachment under that group. Other private
        // media remains available in Inbox and is not sent to the AI bot.
        if (msg.hasMedia || (msg.type && msg.type !== 'chat')) {
          if (msg.hasMedia && msg.downloadMedia) {
            const examGroupId = await findActivePaperExamGroupForSender(phone, fromJid)
            if (examGroupId) {
              const media = await Promise.race([
                msg.downloadMedia(),
                new Promise<undefined>((_, reject) =>
                  setTimeout(() => reject(new Error('WhatsApp exam image download timed out')), 20_000)
                ),
              ])
              if (media?.data && media.mimetype) {
                const messageId = rawEventId || createHash('sha256')
                  .update(`${fromJid}|${rawTimestamp || Date.now()}|${media.data.slice(0, 256)}`)
                  .digest('hex')
                const capture = await capturePaperExamMedia({
                  groupId: examGroupId,
                  senderJid: fromJid,
                  senderPhone: phone,
                  senderName: resolvedName,
                  messageId,
                  media,
                })
                if (capture.captured) {
                  const { schedulePaperExamGrading } = await import('@/lib/paper-exam-grading')
                  schedulePaperExamGrading(capture.submissionId)
                }
              }
            }
          }
          return
        }

        const result = await handleInboundMessage({
          fromPhone: phone,
          fromJid,
          fromName: resolvedName,
          body: msg.body || '',
          inboundKey,
        })

        if (result.reply) {
          // Small human-feeling delay so replies don't arrive instantly —
          // 1.5s minimum + ~40ms per reply character, capped at 6s.
          const delay = Math.min(6000, 1500 + Math.floor((result.reply.length || 0) * 40))
          await new Promise(r => setTimeout(r, delay))
          // Log the outbound row ONLY after client.sendMessage resolves,
          // so the transcript can't lie about a message being delivered
          // when it silently failed to leave the server. Reply is sent to
          // the ORIGINAL inbound JID (not a phone-derived one) so @lid
          // contacts don't blow up with "No LID for user".
          try {
            await sendBotReply(result.fromJid, result.reply, phone)
            await logBotSendSuccess(result.conversationId, result.reply)
            console.log(`[bot] Reply sent to ${result.fromJid} (${result.reply.length} chars)`)
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err)
            console.error(`[bot] Send to ${result.fromJid} failed:`, errMsg)
            await logBotSendFailure(result.conversationId, result.reply, errMsg)
          }
        }
      } catch (err) {
        console.error('[bot] message handler crashed:', err)
      }
    })

    // ── Bot: detect admin's manual outbound → auto-pause 24h ─────
    // message_create fires for BOTH inbound and outbound on this account.
    // We only care about fromMe outbound to individual (non-group) chats
    // that we didn't originate ourselves. Anything the bot sent is in
    // botOutboundKeys and gets consumed; anything else is an admin manual
    // reply and pauses the bot on that thread for 24h.
    type CreatedMsg = {
      fromMe: boolean
      to?: string
      from?: string
      body?: string
      type?: string
      id?: { _serialized?: string }
    }
    client.on('message_create', async (msg: CreatedMsg) => {
      try {
        if (!isCurrentClient()) return
        if (!msg.fromMe) return
        const dest = msg.to || ''
        // Individual (non-group) chats only. Both @c.us and @lid.
        // Groups (@g.us), statuses, and any other suffix are skipped.
        if (!dest.endsWith('@c.us') && !dest.endsWith('@lid')) return
        if (msg.type && msg.type !== 'chat') return
        if (isDuplicateWaEvent('outbound', msg.id?._serialized)) {
          console.log(`[bot] Ignored duplicate outbound ${msg.id?._serialized}`)
          return
        }

        let phone = dest.split('@')[0]?.replace(/\D/g, '')
        if (!phone) return
        const body = msg.body || ''
        if (isWhatsAppBusinessAutoReply(body)) {
          console.log('[bot] Ignored WhatsApp Business automated greeting/away reply')
          return
        }
        // If this outbound was ours, leave its short-lived marker in place
        // for any duplicate event copies and stop.
        // Keyed by full JID so bot outbounds to @lid contacts aren't
        // misclassified as admin manuals.
        if (consumeBotOutbound(dest, body)) return

        if (dest.endsWith('@lid')) {
          try {
            const mappings = await (client as unknown as {
              getContactLidAndPhone: (ids: string[]) => Promise<Array<{ lid: string; pn: string }>>
            }).getContactLidAndPhone([dest])
            const mapped = mappings[0]?.pn?.split('@')[0]?.replace(/\D/g, '')
            if (mapped && mapped.length >= 10) phone = mapped
          } catch { /* legacy LID key remains a safe fallback */ }
        }

        // Otherwise, an admin typed this on their WA. Pause the bot on
        // this thread (indexed by phone digits — matches BotConversation.phone)
        // + log the admin's message onto the transcript so context stays
        // coherent if the pause later expires.
        await pauseForAdminReply(phone)
        await logAdminMessage(phone, body, msg.id?._serialized)
      } catch (err) {
        console.error('[bot] message_create handler crashed:', err)
      }
    })

    client.on('authenticated', async () => {
      if (!isCurrentClient()) return
      console.log('WhatsApp authenticated')
      state.qr = null
      state.authenticatedAt = Date.now()
      if (authWorkaroundStarted) return
      authWorkaroundStarted = true
      logWaEvent('authenticated')

      // Workaround for WhatsApp Web update (Jan 28, 2026) that broke ready event
      // See: https://github.com/pedroslopez/whatsapp-web.js/issues/5758
      const typedClient = client as { pupPage?: { evaluate: (fn: string) => Promise<unknown> } }
      if (typedClient.pupPage) {
        try {
          // Check if already synced and manually trigger the event
          await typedClient.pupPage.evaluate(`
            (async () => {
              const maxWait = 30000;
              const start = Date.now();

              // Wait for AuthStore to be available
              while (!window.AuthStore?.AppState && Date.now() - start < maxWait) {
                await new Promise(r => setTimeout(r, 500));
              }

              if (window.AuthStore?.AppState) {
                const appState = window.AuthStore.AppState;

                // If already synced, manually trigger the sync event
                if (appState.hasSynced) {
                  console.log('[Workaround] AppState already synced, triggering event');
                  if (window.onAppStateHasSyncedEvent) {
                    window.onAppStateHasSyncedEvent();
                  }
                }
              }
            })()
          `)
          console.log('Applied WhatsApp sync workaround')
        } catch (e) {
          console.log('Workaround evaluation failed:', e)
        }
      }
    })

    client.on('auth_failure', (msg: string) => {
      if (!isCurrentClient()) return
      console.error('WhatsApp authentication failed:', msg)
      logWaEvent('auth_failure', msg)
      state.qr = null
      state.lastError = 'WhatsApp authentication failed. Try reconnecting; a fresh scan may be required.'
      state.isConnected = false
      // A transient Target-closed auth event can be followed by `ready`
      // seconds later while WhatsApp reloads. Keep this client as the sole
      // owner during a short grace period so the watchdog cannot start a
      // second Chromium against the same profile. If it does not recover,
      // tear it down fully before reconnecting.
      state.isConnecting = true
      setTimeout(() => {
        if (!isCurrentClient() || state.isConnected || state.intentionalDisconnect) return
        state.isConnecting = false
        fullReconnect().catch(err => console.error('[auth_failure] Reconnect failed:', err))
      }, 10_000)
    })

    client.on('disconnected', (reason: string) => {
      // Late events from a retired browser must not knock its replacement
      // offline or make the AI reply twice.
      if (!isCurrentClient()) {
        logWaEvent('stale_client_disconnected', reason)
        return
      }
      console.log('WhatsApp disconnected:', reason)
      logWaEvent('disconnected', reason)
      state.qr = null
      state.authenticatedAt = undefined
      if (reason === 'LOGOUT') {
        void sessionBackups.revoke().catch(error => logWaEvent('session_backup_failed', String(error)))
        state.lastError = 'WhatsApp logged this device out. Please scan a new code.'
      }
      state.isConnected = false
      state.isConnecting = true
      state.groupsCache = []

      void (async () => {
        await destroyClientHard()
        if (state.generation !== generation) return
        state.isConnecting = false
        if (state.intentionalDisconnect) return
        console.log('[WhatsApp] Will attempt to reconnect in 10 seconds...')
        setTimeout(() => {
          if (!state.isConnected && !state.isConnecting && !state.intentionalDisconnect) {
            console.log('[WhatsApp] Auto-reconnecting...')
            connectWhatsApp().catch(err => {
              console.error('[WhatsApp] Auto-reconnect failed:', err)
            })
          }
        }, 10000)
      })()
    })

    await client.initialize()
    if (!isCurrentClient()) return

    // Attach only after initialize has created pupPage. Previously this block
    // ran before launch, so the crash/close handlers were never installed.
    const typedClientForCrash = client as { pupPage?: { on: (event: string, handler: (error: Error) => void) => void } }
    if (typedClientForCrash.pupPage) {
      typedClientForCrash.pupPage.on('error', (error: Error) => {
        if (!isCurrentClient()) return
        console.error('[WhatsApp] Page error:', error.message)
        logWaEvent('page_error', error.message)
        if (error.message.includes('detached') || error.message.includes('Target closed')) {
          console.log('[WhatsApp] Page detached, marking as disconnected')
          state.isConnected = false
          state.isConnecting = true
          setTimeout(() => {
            if (!isCurrentClient() || state.isConnected || state.intentionalDisconnect) return
            state.isConnecting = false
            fullReconnect().catch(err => console.error('[page_error] Reconnect failed:', err))
          }, 5_000)
        }
      })

      typedClientForCrash.pupPage.on('close', () => {
        if (!isCurrentClient()) return
        console.log('[WhatsApp] Page closed unexpectedly')
        logWaEvent('page_closed', 'Chromium page closed (often an OOM kill / crash)')
        state.isConnected = false
        state.isConnecting = false
        // Previously this just went dark until someone noticed — reconnect instead
        if (!state.intentionalDisconnect) {
          setTimeout(() => {
            if (!state.isConnected && !state.isConnecting) {
              fullReconnect().catch(err => console.error('[page_closed] Reconnect failed:', err))
            }
          }, 5000)
        }
      })
    }

  } catch (error) {
    // A retired initialize() may reject after its replacement is already up.
    // It must never destroy or change that newer client.
    if (state.generation !== generation) return
    const errMsg = error instanceof Error ? error.message : String(error)
    console.error('WhatsApp connection error:', error)
    logWaEvent('connect_error', errMsg)
    state.lastError = 'WhatsApp could not start. Reconnect to retry without deleting the saved session.'
    state.isConnecting = false
    // A failed initialize can leave a live Chromium behind — make sure it's dead,
    // or it'll eat memory and hold the profile lock against the next attempt.
    await destroyClientHard()
    // "Execution context was destroyed" during initialize = the WA page
    // navigated/reloaded mid-injection, usually a stale cached web bundle.
    // Clearing it is safe (no auth data) and fixes the loop on the next try.
    if (errMsg.includes('Execution context was destroyed')) {
      await clearWebCache()
    }
    throw error
  }
}

export async function disconnectWhatsApp(): Promise<void> {
  state.generation = (state.generation || 0) + 1
  await sessionBackups.revoke()
  state.intentionalDisconnect = true // user asked for this — watchdog must not undo it
  if (state.client) {
    const client = state.client as DestroyableWhatsAppClient & { logout: () => Promise<void> }
    state.client = null
    state.isConnected = false
    state.isConnecting = false
    try {
      await client.logout()
    } catch {
      // Ignore logout errors
    }
    await destroyClientInstance(client)
    state.qr = null
    state.groupsCache = []
  }
}

async function syncGroups(): Promise<void> {
  if (!state.client || !state.isConnected) return

  try {
    console.log('Syncing groups...')

    // Wait for WhatsApp Web to fully initialize after the Jan 28 2026 update
    // The Store object needs time to populate
    await new Promise(resolve => setTimeout(resolve, 5000))

    const client = state.client as {
      getChats: () => Promise<Array<{
        id: { _serialized: string }
        name: string
        isGroup: boolean
        groupMetadata?: { participants: Array<unknown> }
      }>>
      pupPage?: { evaluate: <T>(fn: string) => Promise<T> }
    }

    let groups: Array<{
      id: { _serialized: string }
      name: string
      isGroup: boolean
      groupMetadata?: { participants: Array<unknown> }
    }> = []

    // Helper to check if page/frame is still attached
    const isPageAttached = async (): Promise<boolean> => {
      if (!client.pupPage) return false
      try {
        await client.pupPage.evaluate<boolean>('true')
        return true
      } catch (e) {
        const errorMsg = String(e)
        if (errorMsg.includes('detached') || errorMsg.includes('Target closed') || errorMsg.includes('context was destroyed')) {
          console.log('[syncGroups] Page/frame is detached')
          return false
        }
        return true // Other errors might be transient
      }
    }

    // First try the standard getChats method
    try {
      const chats = await client.getChats()
      // Filter groups by isGroup flag OR by @g.us suffix (more reliable)
      groups = chats.filter(chat => chat.isGroup || chat.id._serialized.endsWith('@g.us'))
      console.log(`getChats returned ${groups.length} groups (from ${chats.length} total chats)`)
    } catch (getChatsError) {
      const errorMsg = String(getChatsError)
      console.log('getChats failed:', errorMsg)

      // Detached frame OR broken Store (getChat-class after a WA web update) —
      // both need a fresh reconnect, not a same-page retry.
      if (isDeadFrameError(errorMsg)) {
        console.log('[syncGroups] Dead frame / broken Store, triggering full reconnect...')
        logWaEvent('getchats_dead', errorMsg.slice(0, 100))
        state.isConnected = false
        await fullReconnect()
        return
      }
    }

    // If getChats returned no groups, just log it — database groups are still available
    if (groups.length === 0) {
      console.log('[syncGroups] getChats returned 0 groups — will use database cache')
    }

    const groupInfos: GroupInfo[] = []

    for (const group of groups) {
      const participantCount = group.groupMetadata?.participants?.length || 0
      const groupName = group.name || 'Unknown Group'

      groupInfos.push({
        id: group.id._serialized,
        name: groupName,
        participantCount
      })

      // Only upsert to DB if group has a name
      if (group.name) {
        await prisma.group.upsert({
          where: { id: group.id._serialized },
          update: {
            name: group.name,
            participantCount,
            lastSynced: new Date()
          },
          create: {
            id: group.id._serialized,
            name: group.name,
            participantCount
          }
        })
      }
    }

    state.groupsCache = groupInfos
    state.lastGroupSync = Date.now()
    console.log(`Synced ${groups.length} groups`)
  } catch (error) {
    console.error('Error syncing groups:', error)
  }
}

export async function getGroups(): Promise<GroupInfo[]> {
  // Return cached groups if available and fresh
  if (state.groupsCache && state.groupsCache.length > 0 && Date.now() - state.lastGroupSync < CACHE_TTL) {
    return state.groupsCache
  }

  // If not connected, return from database
  if (!state.client || !state.isConnected) {
    const dbGroups = await prisma.group.findMany({
      orderBy: { name: 'asc' }
    })
    return dbGroups.map(g => ({
      id: g.id,
      name: g.name,
      participantCount: g.participantCount,
      moduleNumber: g.moduleNumber ?? null,
      lastMessageDate: g.lastMessageDate ?? null,
      lastMessagePreview: g.lastMessagePreview ?? null
    }))
  }

  // Fetch fresh from WhatsApp
  await syncGroups()
  return state.groupsCache
}

export async function getGroupParticipants(groupId: string): Promise<ParticipantInfo[]> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  // Type for wwebjs GroupChat which has additional methods
  interface GroupChat {
    id: { _serialized: string }
    name: string
    isGroup: boolean
    participants: Array<{
      id: { _serialized: string; user: string }
      isAdmin: boolean
      isSuperAdmin: boolean
    }>
    groupMetadata?: {
      participants: Array<{
        id: { _serialized: string; user: string }
        isAdmin: boolean
        isSuperAdmin: boolean
      }>
    }
  }

  const client = state.client as {
    getChatById: (id: string) => Promise<GroupChat>
    getContactById: (id: string) => Promise<{
      id: { _serialized: string; user: string }
      name?: string
      pushname?: string
      number: string
    }>
    // Access internal methods
    pupPage?: {
      evaluate: <T>(fn: string) => Promise<T>
    }
  }

  console.log(`[getGroupParticipants] Fetching participants for ${groupId}`)

  // Get chat data via getChatById (no pupPage cache manipulation — it causes timeouts in Docker)
  const chat = await client.getChatById(groupId)

  if (!chat.isGroup) {
    throw new Error('Not a group chat')
  }

  // Get participants from the chat object or groupMetadata
  let chatParticipants = chat.participants || []
  if (chatParticipants.length === 0 && chat.groupMetadata?.participants) {
    chatParticipants = chat.groupMetadata.participants
  }

  console.log(`[getGroupParticipants] Found ${chatParticipants.length} participants`)

  // A single wwebjs getContactById call can remain pending forever after
  // WhatsApp Web changes its internal contact store. The old serial loop then
  // prevented *every* member in the group from being saved. Resolve contacts
  // with bounded concurrency and a short timeout; the participant's raw JID
  // still gives us a usable fallback row when one lookup is unhealthy.
  const participants = new Array<ParticipantInfo>(chatParticipants.length)
  const CONTACT_LOOKUP_TIMEOUT_MS = 4_000
  const CONTACT_LOOKUP_CONCURRENCY = 6
  let nextParticipantIndex = 0

  const resolveParticipant = async () => {
    while (nextParticipantIndex < chatParticipants.length) {
      const index = nextParticipantIndex++
      const participant = chatParticipants[index]
      let contact: Awaited<ReturnType<typeof client.getContactById>> | null = null

      try {
        contact = await Promise.race([
          client.getContactById(participant.id._serialized),
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('contact lookup timed out')), CONTACT_LOOKUP_TIMEOUT_MS)
          }),
        ])
      } catch (error) {
        console.warn(
          `[getGroupParticipants] Using JID fallback for ${participant.id._serialized}: ${error instanceof Error ? error.message : String(error)}`
        )
      }

      participants[index] = {
        id: participant.id._serialized,
        phone: contact?.number || participant.id.user,
        name: contact?.name || null,
        pushName: contact?.pushname || null,
        isAdmin: participant.isAdmin || false,
        isSuperAdmin: participant.isSuperAdmin || false,
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(CONTACT_LOOKUP_CONCURRENCY, chatParticipants.length) },
      () => resolveParticipant()
    )
  )

  // Enrich: fill in missing names from SQLite Contact table
  // (names set by wizard or manual entry that WhatsApp doesn't know about)
  const missingNameIds = participants.filter(p => !p.name).map(p => p.id)
  if (missingNameIds.length > 0) {
    const savedContacts = await prisma.contact.findMany({
      where: { id: { in: missingNameIds } },
      select: { id: true, name: true, pushName: true },
    })
    const savedById = new Map(savedContacts.map(contact => [contact.id, contact]))
    for (const participant of participants) {
      const saved = savedById.get(participant.id)
      if (!participant.name && saved?.name) participant.name = saved.name
      if (!participant.pushName && saved?.pushName) participant.pushName = saved.pushName
    }
  }

  // Anyone we sent an invite link to who now appears in the group has joined
  await resolveJoinedInvites(groupId, participants.map(p => p.phone))

  return participants
}

export async function getGroupInfo(groupId: string): Promise<{ name: string; participantCount: number }> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    getChatById: (id: string) => Promise<{
      name: string
      participants?: Array<unknown>
    }>
  }

  const chat = await client.getChatById(groupId)
  return {
    name: chat.name,
    participantCount: chat.participants?.length || 0
  }
}

export interface PendingInvite {
  phone: string
  name: string | null
  status: 'unsent' | 'pending'
  invitedAt: Date
}

// Students who still need to join, including both successfully delivered
// invites and students whose private invite message still needs sending.
export async function getPendingInvites(groupId: string): Promise<PendingInvite[]> {
  const invites = await prisma.groupInvite.findMany({
    where: { groupId, status: { in: ['unsent', 'pending'] } },
    orderBy: { invitedAt: 'desc' },
  })
  if (invites.length === 0) return []

  // Contact ids exist both with and without the +1 country code
  const contactIds = invites.flatMap(i => {
    const ids = [`${i.phone}@c.us`]
    if (i.phone.length === 11 && i.phone.startsWith('1')) ids.push(`${i.phone.slice(1)}@c.us`)
    if (i.phone.length === 10) ids.push(`1${i.phone}@c.us`)
    return ids
  })
  const contacts = await prisma.contact.findMany({
    where: { id: { in: contactIds } },
    select: { id: true, name: true, pushName: true },
  })
  const nameByPhone = new Map<string, string>()
  for (const c of contacts) {
    const digits = c.id.replace('@c.us', '')
    const name = c.name || c.pushName
    if (name) {
      nameByPhone.set(digits, name)
      nameByPhone.set(digits.replace(/^1/, ''), name)
    }
  }

  return invites.map(i => ({
    phone: i.phone,
    name: i.name || nameByPhone.get(i.phone) || nameByPhone.get(i.phone.replace(/^1/, '')) || null,
    status: i.status === 'unsent' ? 'unsent' : 'pending',
    invitedAt: i.invitedAt,
  }))
}

// Track whether the student merely needs an invite or actually received it.
export async function recordGroupInvite(
  groupId: string,
  phone: string,
  status: 'unsent' | 'pending' = 'pending'
): Promise<void> {
  const cleaned = phone.replace(/[^0-9]/g, '')
  if (!cleaned) return
  try {
    await prisma.groupInvite.upsert({
      where: { groupId_phone: { groupId, phone: cleaned } },
      update: { status, invitedAt: new Date(), joinedAt: null },
      create: { groupId, phone: cleaned, status },
    })
  } catch (e) {
    console.log('[recordGroupInvite] Failed:', e)
  }
}

// Flip outstanding invites to "joined" once their phone shows up in the group's
// actual participant list. Called from getGroupParticipants, which every
// group-detail refresh goes through.
async function resolveJoinedInvites(groupId: string, participantPhones: string[]): Promise<void> {
  try {
    const pending = await prisma.groupInvite.findMany({
      where: { groupId, status: { in: ['unsent', 'pending'] } },
    })
    if (pending.length === 0) return

    // Match with and without the +1 country code (numbers appear both ways)
    const phoneSet = new Set<string>()
    for (const p of participantPhones) {
      const c = p.replace(/[^0-9]/g, '')
      if (!c) continue
      phoneSet.add(c)
      if (c.length === 11 && c.startsWith('1')) phoneSet.add(c.slice(1))
      if (c.length === 10) phoneSet.add('1' + c)
    }

    for (const invite of pending) {
      if (phoneSet.has(invite.phone)) {
        await prisma.groupInvite.update({
          where: { id: invite.id },
          data: { status: 'joined', joinedAt: new Date() },
        })
        console.log(`[resolveJoinedInvites] ${invite.phone} joined ${groupId}`)
      }
    }
  } catch (e) {
    console.log('[resolveJoinedInvites] Failed:', e)
  }
}

export async function addParticipantToGroup(groupId: string, phone: string): Promise<{ success: boolean; error?: string; inviteSent?: boolean; inviteLink?: string; rateLimited?: boolean }> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    getChatById: (id: string) => Promise<{ name: string }>
    getNumberId: (phone: string) => Promise<{ _serialized: string } | null>
  }

  // WhatsApp Web currently logs the linked device out as soon as a direct
  // add is rejected by the student's privacy settings (code 403), even when
  // its broken Invite V4 fallback is disabled. Existing groups therefore use
  // a normal private group-link message only. The group-creation RPC still
  // directly adds every selected student WhatsApp permits in one operation.
  await recordGroupInvite(groupId, phone, 'unsent').catch(() => {})

  try {
    const inviteLink = await getGroupInviteLink(groupId)
    if (!inviteLink) {
      return { success: false, error: 'Student saved, but the group invite link is unavailable' }
    }

    const resolved = await client.getNumberId(phone).catch(() => null)
    if (!resolved?._serialized) {
      return {
        success: false,
        error: 'This number has no WhatsApp account — send the invite link by SMS or email',
        inviteLink,
      }
    }

    const chat = await client.getChatById(groupId)
    await sendPrivateMessage(
      phone,
      `You've been invited to join *${chat.name || 'your Qazi class group'}*!\n\nTap here to join:\n${inviteLink}`
    )
    await recordGroupInvite(groupId, phone, 'pending').catch(() => {})
    console.log(`[addParticipant] Safe invite link sent to ${phone}`)
    return { success: true, inviteSent: true, inviteLink }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    console.error('[addParticipant] error:', errMsg)
    // Return the error instead of throwing so the caller (API route) can
    // surface a specific message rather than a generic 500.
    return { success: false, error: errMsg }
  }
}

/**
 * One direct add of a single number to an existing group.
 *
 * A privacy rejection (403) can log the linked WhatsApp device out even
 * when Invite V4 is disabled — that is why ordinary group adds only send
 * the invite link. This is the explicit staff opt-in: Invite V4 stays off,
 * the call is made once, and there is no invite-message fallback. Callers
 * must stop and tell staff to scan the QR code when `disconnected` is set.
 */
export async function addParticipantDirectOnce(
  groupId: string,
  phone: string,
): Promise<{ success: boolean; statusCode?: number; error?: string; disconnected: boolean }> {
  if (!state.client || !state.isConnected) {
    return { success: false, disconnected: false, error: 'WhatsApp not connected' }
  }

  const jid = phoneToJid(phone)
  const client = state.client as {
    getChatById: (id: string) => Promise<{
      addParticipants: (
        participantIds: string[],
        options?: { autoSendInviteV4?: boolean; sleep?: number | number[] },
      ) => Promise<unknown>
    }>
  }

  const disconnectedMessage = 'WhatsApp disconnected. Open Connect and scan the QR code before the school WhatsApp can send or receive again.'

  let raw: unknown
  try {
    const chat = await client.getChatById(groupId)
    // Exactly one attempt. sleep 0 skips the library's between-participant pause.
    raw = await chat.addParticipants([jid], { autoSendInviteV4: false, sleep: 0 })
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    const disconnected = await observeWhatsAppConnection()
    return {
      success: false,
      disconnected,
      error: disconnected ? disconnectedMessage : errMsg,
    }
  }

  const disconnected = await observeWhatsAppConnection()
  const parsed = interpretParticipantAdd(raw, jid)
  if (disconnected) {
    return {
      success: false,
      disconnected: true,
      statusCode: parsed.statusCode,
      error: disconnectedMessage,
    }
  }
  if (!parsed.success) {
    const privacy = parsed.statusCode === 403
    return {
      success: false,
      disconnected: false,
      statusCode: parsed.statusCode,
      error: privacy
        ? 'WhatsApp rejected the add (403). The student privacy settings blocked it. No invite message was sent, and this was not retried.'
        : parsed.error || 'WhatsApp did not add the number',
    }
  }
  return { success: true, disconnected: false, statusCode: parsed.statusCode }
}

/** Watch the session after a direct add. Does not send or add again. */
async function observeWhatsAppConnection(): Promise<boolean> {
  const deadline = Date.now() + 1500
  while (Date.now() < deadline) {
    if (!state.isConnected) return true
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  return !state.isConnected
}

function interpretParticipantAdd(
  raw: unknown,
  jid: string,
): { success: boolean; statusCode?: number; error?: string } {
  if (typeof raw === 'string') return { success: false, error: raw }
  if (!raw || typeof raw !== 'object') return { success: false, error: 'WhatsApp returned no result' }
  const record = raw as Record<string, { statusCode?: number; code?: number; message?: string }>
  const entry = record[jid] || Object.values(record)[0]
  if (!entry || typeof entry !== 'object') {
    return { success: false, error: 'WhatsApp returned no participant result' }
  }
  const statusCode = typeof entry.statusCode === 'number' ? entry.statusCode : entry.code
  if (statusCode === 200 || statusCode === 409) return { success: true, statusCode }
  return {
    success: false,
    statusCode,
    error: entry.message || (statusCode ? `WhatsApp status ${statusCode}` : 'WhatsApp did not add the number'),
  }
}

export async function getGroupInviteLink(groupId: string): Promise<string | null> {
  if (!state.client || !state.isConnected) return null

  const cached = whatsappInviteLinks.get(groupId)
  if (cached) return cached

  const persisted = await prisma.group.findUnique({
    where: { id: groupId },
    select: { inviteLink: true },
  }).catch(() => null)
  if (persisted?.inviteLink) {
    whatsappInviteLinks.set(groupId, persisted.inviteLink)
    return persisted.inviteLink
  }

  const rememberLink = async (link: string): Promise<void> => {
    whatsappInviteLinks.set(groupId, link)
    await prisma.group.updateMany({
      where: { id: groupId },
      data: { inviteLink: link },
    }).catch(error => console.warn('[getGroupInviteLink] Could not persist link:', error))
  }

  type InvitePage = {
    evaluate: {
      <T>(fn: () => T | Promise<T>): Promise<T>
      <T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>
    }
    mouse: { click: (x: number, y: number) => Promise<void> }
    waitForFunction: (fn: () => unknown, options?: { timeout?: number }) => Promise<unknown>
  }
  const client = state.client as {
    getChatById: (id: string) => Promise<{ getInviteCode: () => Promise<string> }>
    interface?: { openChatWindow: (id: string) => Promise<void> }
    pupPage?: InvitePage
  }
  const fetchLink = async (): Promise<string | null> => {
    const chat = await client.getChatById(groupId)
    const code = await chat.getInviteCode()
    return code ? `https://chat.whatsapp.com/${code}` : null
  }

  try {
    const link = await fetchLink()
    if (link) await rememberLink(link)
    return link
  } catch (firstError) {
    // WhatsApp moved fetchMexGroupInviteCode into the lazy-loaded "Invite to
    // group via link" bundle. Load the official bundle directly before
    // falling back to driving the WhatsApp UI. This never changes group
    // membership or resets the existing reusable invite link.
    if (!client.interface || !client.pupPage) {
      console.error('[getGroupInviteLink] Failed:', firstError)
      return null
    }

    try {
      const lazyLink = await client.pupPage.evaluate(async (targetGroupId: string) => {
        type InviteCodeModule = {
          fetchMexGroupInviteCode?: (groupId: string) => Promise<string | undefined>
        }
        type InviteDrawerModule = {
          requireBundle?: () => Promise<unknown>
        }
        type WindowWithRequire = Window & {
          require: (name: string) => InviteCodeModule & InviteDrawerModule
        }

        const waWindow = window as WindowWithRequire
        const drawer = waWindow.require('WAWebGroupInviteLinkDrawerLoadable')
        if (typeof drawer.requireBundle === 'function') {
          await drawer.requireBundle()
        }

        const job = waWindow.require('WAWebMexFetchGroupInviteCodeJob')
        if (typeof job.fetchMexGroupInviteCode !== 'function') return null
        const code = await job.fetchMexGroupInviteCode(targetGroupId)
        return code ? `https://chat.whatsapp.com/${code}` : null
      }, groupId)
      if (lazyLink) {
        await rememberLink(lazyLink)
        return lazyLink
      }
    } catch (lazyError) {
      console.warn('[getGroupInviteLink] Lazy invite bundle failed:', lazyError)
    }

    if (!globalForWhatsApp.whatsappInviteLoader) {
      globalForWhatsApp.whatsappInviteLoader = (async () => {
        const page = client.pupPage!
        await client.interface!.openChatWindow(groupId)
        await new Promise(resolve => setTimeout(resolve, 500))

        // A fresh login can show a "What's new" card over the group header.
        await page.evaluate(() => {
          const continueButton = Array.from(document.querySelectorAll('button,[role="button"]'))
            .find(el => (el.textContent || '').trim() === 'Continue')
          if (continueButton) {
            const visibleClose = Array.from(document.querySelectorAll('[aria-label="Close"]'))
              .find(el => {
                const box = (el as HTMLElement).getBoundingClientRect()
                return box.width > 0 && box.height > 0
              }) as HTMLElement | undefined
            visibleClose?.click()
          }
        })
        await new Promise(resolve => setTimeout(resolve, 250))

        const inviteRowIsOpen = await page.evaluate(() =>
          Array.from(document.querySelectorAll('[role="button"],button,[tabindex="0"]'))
            .some(el => {
              const label = `${el.getAttribute('aria-label') || ''} ${el.textContent || ''}`.toLowerCase()
              return label.includes('invite') && label.includes('link')
            })
        )
        if (!inviteRowIsOpen) {
          const opened = await page.evaluate(() => {
            const selectors = [
              '[title="Profile details"]',
              '[data-testid="conversation-info-header"]',
              'header [role="button"][title]',
              'header span[title]',
            ]
            for (const selector of selectors) {
              const el = document.querySelector(selector) as HTMLElement | null
              if (!el) continue
              const box = el.getBoundingClientRect()
              if (box.width > 0 && box.height > 0) {
                el.click()
                return true
              }
            }
            return false
          })
          if (!opened) throw new Error('Could not open WhatsApp group info')
          await page.waitForFunction(() =>
            Array.from(document.querySelectorAll('[role="button"],button,[tabindex="0"]'))
              .some(el => {
                const label = `${el.getAttribute('aria-label') || ''} ${el.textContent || ''}`.toLowerCase()
                return label.includes('invite') && label.includes('link')
              }),
          { timeout: 15000 })
        }

        await page.evaluate(() => {
          const row = Array.from(document.querySelectorAll('[role="button"],button,[tabindex="0"]'))
            .find(el => {
              const label = `${el.getAttribute('aria-label') || ''} ${el.textContent || ''}`.toLowerCase()
              return label.includes('invite') && label.includes('link')
            }) as HTMLElement | undefined
          row?.click()
        })
        await page.waitForFunction(() => {
          try {
            type WindowWithRequire = Window & {
              require: (name: string) => { fetchMexGroupInviteCode?: unknown }
            }
            const moduleReady = typeof (window as WindowWithRequire)
              .require('WAWebMexFetchGroupInviteCodeJob')?.fetchMexGroupInviteCode === 'function'
            const linkVisible = Array.from(document.querySelectorAll('a,[role="textbox"],input'))
              .some(el => `${el.getAttribute('href') || ''} ${(el as HTMLInputElement).value || ''} ${el.textContent || ''}`
                .includes('chat.whatsapp.com/'))
            return moduleReady || linkVisible
          } catch {
            return false
          }
        }, { timeout: 15000 })
      })().finally(() => {
        globalForWhatsApp.whatsappInviteLoader = null
      })
    }

    try {
      await globalForWhatsApp.whatsappInviteLoader
      const visibleLink = await client.pupPage.evaluate(() => {
        const candidates = Array.from(document.querySelectorAll('a,[role="textbox"],input'))
        for (const element of candidates) {
          const text = `${element.getAttribute('href') || ''} ${(element as HTMLInputElement).value || ''} ${element.textContent || ''}`
          const match = text.match(/https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]+/)
          if (match) return match[0]
        }
        return null
      }).catch(() => null)
      if (visibleLink) {
        await rememberLink(visibleLink)
        return visibleLink
      }
      const link = await fetchLink()
      if (link) await rememberLink(link)
      return link
    } catch (retryError) {
      const visibleLink = await client.pupPage?.evaluate(() => {
        const text = document.body?.innerText || ''
        return text.match(/https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]+/)?.[0] || null
      }).catch(() => null)
      if (visibleLink) {
        await rememberLink(visibleLink)
        return visibleLink
      }
      console.error('[getGroupInviteLink] Failed after loading invite screen:', retryError)
      return null
    }
  }
}

// Safely invite multiple students. Direct bulk group mutations are disabled
// because current WhatsApp Web builds can invalidate the linked session.
export async function addParticipantsToGroupBulk(
  groupId: string,
  phones: string[]
): Promise<Array<{ phone: string; success: boolean; inviteSent?: boolean; error?: string }>> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const results: Array<{ phone: string; success: boolean; inviteSent?: boolean; error?: string }> = []
  for (const phone of phones) {
    try {
      const result = await addParticipantToGroup(groupId, phone)
      results.push({
        phone,
        success: result.success,
        inviteSent: result.inviteSent,
        ...(result.error ? { error: result.error } : {}),
      })
    } catch (error) {
      results.push({
        phone,
        success: false,
        error: error instanceof Error ? error.message : 'Invite failed',
      })
    }
    await new Promise(resolve => setTimeout(resolve, 1500))
  }

  return results
}

export async function setGroupDescription(groupId: string, description: string): Promise<{ success: boolean; error?: string }> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  try {
    const client = state.client as {
      getChatById: (id: string) => Promise<{
        setDescription: (desc: string) => Promise<boolean>
      }>
    }

    const chat = await client.getChatById(groupId)
    await chat.setDescription(description)
    console.log(`[setGroupDescription] Updated description for ${groupId}`)
    return { success: true }
  } catch (error) {
    console.error('Set group description error:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to set description' }
  }
}

export async function createWhatsAppGroup(name: string, participantPhones: string[]): Promise<{ groupId: string; title: string }> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  type WidLike = { _serialized?: string; $1?: string; user?: string; server?: string }
  type CreateResult = {
    gid?: WidLike | string
    title?: string
    participants?: Record<string, { statusCode?: number }> | Array<{ id?: WidLike; statusCode?: number }>
  }

  const client = state.client as {
    createGroup: (title: string, participants: string[], options?: { autoSendInviteV4?: boolean }) => Promise<CreateResult | string>
    getChats: () => Promise<Array<{ id: WidLike; name: string; isGroup: boolean; timestamp: number }>>
  }

  const serializedWid = (wid: WidLike | string | undefined): string | null => {
    if (!wid) return null
    if (typeof wid === 'string') return wid.includes('@') ? wid : null
    return wid._serialized || wid.$1 || (wid.user && wid.server ? `${wid.user}@${wid.server}` : null)
  }

  const recoverCreatedGroup = async (): Promise<{ groupId: string; title: string } | null> => {
    console.log(`[createGroup] Searching chats for a newly-created group named "${name}"...`)
    try {
      await new Promise(r => setTimeout(r, 3000))
      const chats = await client.getChats()
      const matchingGroups = chats
        .filter(c => (c.isGroup || c.id?.server === 'g.us') && c.name === name)
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))

      for (const group of matchingGroups) {
        const groupId = serializedWid(group.id)
        if (groupId) {
          console.log(`[createGroup] Recovered group ID: ${groupId}`)
          return { groupId, title: group.name }
        }
      }
    } catch (recoveryError) {
      console.error('[createGroup] Recovery failed:', recoveryError)
    }
    return null
  }

  const parseResult = (result: CreateResult | string): { groupId: string; title: string } => {
    if (typeof result === 'string') {
      throw new Error(result)
    }
    const groupId = serializedWid(result?.gid)
    if (!groupId) {
      throw new Error('WhatsApp created no usable group ID')
    }
    return { groupId, title: result.title || name }
  }

  try {
    // Send the selected students in the creation RPC. This is one WhatsApp
    // operation and avoids the anti-spam throttling caused by dozens of
    // individual add-participant requests. The patched client loads the
    // lazy WhatsApp group-creation module before making this call.
    const participantJids = participantPhones.map(phoneToJid)
    console.log(`[createGroup] Creating group "${name}" with ${participantJids.length} participant(s)`)
    const result = await client.createGroup(name, participantJids, { autoSendInviteV4: false })
    const created = parseResult(result)
    console.log(`[createGroup] Group created: ${created.groupId}`)
    return created
  } catch (error) {
    console.error('Create group error:', error)

    // WhatsApp occasionally creates the group successfully and then throws
    // while serializing its response. Recover it instead of creating a duplicate.
    const recovered = await recoverCreatedGroup()
    if (recovered) return recovered

    throw error
  }
}

export async function removeParticipantFromGroup(groupId: string, participantId: string): Promise<void> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  try {
    const client = state.client as {
      getChatById: (id: string) => Promise<{
        removeParticipants: (participants: string[]) => Promise<unknown>
      }>
    }

    console.log(`Removing participant ${participantId} from group ${groupId}`)

    const chat = await client.getChatById(groupId)
    const result = await chat.removeParticipants([participantId])
    console.log('Remove participant result:', result)

    // Small delay to let WhatsApp propagate the change
    await new Promise(resolve => setTimeout(resolve, 1500))
  } catch (error) {
    console.error('Remove participant error:', error)
    throw error
  }
}

// Extract module number from message text (e.g., "Today's Module 7 Class")
function extractModuleNumber(text: string): number | null {
  const match = text.match(/module\s*(\d+)/i)
  return match ? parseInt(match[1], 10) : null
}

export async function sendMessageToGroup(groupId: string, message: string): Promise<void> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    sendMessage: (chatId: string, content: string) => Promise<unknown>
  }

  console.log(`Sending message to group ${groupId}`)

  try {
    await client.sendMessage(groupId, message)
    console.log(`Group message sent to ${groupId}`)
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error)
    console.error(`Send group message error for ${groupId}:`, errMsg)

    // Detect detached frame / dead Chromium session — mark as disconnected so next reconnect triggers
    if (isDeadFrameError(errMsg)) {
      console.log('[sendMessageToGroup] Detected dead frame, marking WhatsApp as disconnected for reconnect')
      state.isConnected = false
      fullReconnect().catch(err => console.error('[sendMessageToGroup] Reconnect failed:', err))
    }

    throw new Error(errMsg)
  }
}

export interface GroupLastMessage {
  body: string
  timestamp: Date
  moduleNumber: number | null
}

export async function getGroupLastMessage(groupId: string): Promise<GroupLastMessage | null> {
  if (!state.client || !state.isConnected) {
    return null
  }

  try {
    const client = state.client as {
      getChatById: (id: string) => Promise<{
        fetchMessages: (options: { limit: number }) => Promise<Array<{
          body: string
          timestamp: number
          fromMe: boolean
        }>>
      }>
    }

    const chat = await client.getChatById(groupId)
    const messages = await chat.fetchMessages({ limit: 50 })

    // Find the highest module number (most recent class)
    let highestModule: number | null = null
    let highestModuleMsg: { body: string; timestamp: number } | null = null

    for (const msg of messages) {
      const moduleNumber = extractModuleNumber(msg.body)
      if (moduleNumber !== null && (highestModule === null || moduleNumber > highestModule)) {
        highestModule = moduleNumber
        highestModuleMsg = msg
      }
    }

    if (highestModuleMsg !== null) {
      return {
        body: highestModuleMsg.body,
        timestamp: new Date(highestModuleMsg.timestamp * 1000),
        moduleNumber: highestModule
      }
    }

    // If no module message found, return the last message
    if (messages.length > 0) {
      const lastMsg = messages[0]
      return {
        body: lastMsg.body,
        timestamp: new Date(lastMsg.timestamp * 1000),
        moduleNumber: null
      }
    }

    return null
  } catch (error) {
    console.error(`Error getting last message for group ${groupId}:`, error)
    return null
  }
}

async function dbGroupsFallback(): Promise<GroupInfo[]> {
  const dbGroups = await prisma.group.findMany({
    orderBy: { name: 'asc' }
  })
  return dbGroups.map(g => ({
    id: g.id,
    name: g.name,
    participantCount: g.participantCount,
    moduleNumber: g.moduleNumber ?? null,
    lastMessageDate: g.lastMessageDate ?? null,
    lastMessagePreview: g.lastMessagePreview ?? null
  }))
}

export async function getGroupsWithDetails(): Promise<GroupInfo[]> {
  if (!state.client || !state.isConnected) {
    // Return from database if not connected
    return dbGroupsFallback()
  }

  // Already sweeping? Join that sweep instead of starting another.
  if (detailsSweepInFlight) return detailsSweepInFlight

  // Swept recently? The DB has those results — don't hit Chromium again yet.
  if (Date.now() - lastDetailsSweep < DETAILS_SWEEP_COOLDOWN) {
    return dbGroupsFallback()
  }

  detailsSweepInFlight = sweepGroupDetails().finally(() => {
    detailsSweepInFlight = null
    lastDetailsSweep = Date.now()
  })
  return detailsSweepInFlight
}

async function sweepGroupDetails(): Promise<GroupInfo[]> {
  const client = state.client as {
    getChats: () => Promise<Array<{
      id: { _serialized: string }
      name: string
      isGroup: boolean
      groupMetadata?: { participants: Array<unknown> }
      lastMessage?: {
        body: string
        timestamp: number
      }
      timestamp?: number
      fetchMessages: (options: { limit: number }) => Promise<Array<{
        body: string
        timestamp: number
      }>>
    }>>
    searchMessages: (query: string, options?: { chatId?: string; limit?: number }) => Promise<Array<{
      body: string
      timestamp: number
      from: string
    }>>
    pupPage?: {
      evaluate: <T>(fn: string) => Promise<T>
    }
  }

  try {
    console.log('Fetching groups with details...')
    const chats = await client.getChats()
    const groups = chats.filter(chat => chat.isGroup)

    const groupInfos: GroupInfo[] = []

    for (const group of groups) {
      const participantCount = group.groupMetadata?.participants?.length || 0
      let moduleNumber: number | null = null
      let lastMessageDate: Date | null = null
      let lastMessagePreview: string | null = null
      let moduleMessageDate: Date | null = null

      // Get last message date from the chat
      if (group.lastMessage) {
        lastMessageDate = new Date(group.lastMessage.timestamp * 1000)
        lastMessagePreview = group.lastMessage.body?.substring(0, 100) || null
      } else if (group.timestamp) {
        lastMessageDate = new Date(group.timestamp * 1000)
      }

      // ALWAYS search for the highest module number in the chat
      // First try searchMessages API
      try {
        const searchResults = await client.searchMessages('module', {
          chatId: group.id._serialized,
          limit: 50
        })

        console.log(`[Module Search] Group "${group.name}": searchMessages returned ${searchResults.length} results`)

        for (const msg of searchResults) {
          const foundModule = extractModuleNumber(msg.body || '')
          if (foundModule !== null && (moduleNumber === null || foundModule > moduleNumber)) {
            moduleNumber = foundModule
            moduleMessageDate = new Date(msg.timestamp * 1000)
            lastMessagePreview = msg.body?.substring(0, 100) || null
            console.log(`[Module Search] Found Module ${foundModule} from ${moduleMessageDate}`)
          }
        }
      } catch (err) {
        console.log(`[Module Search] searchMessages failed for "${group.name}":`, err)
        // Search might fail, continue to fetchMessages
      }

      // Also try fetchMessages to catch any that search might have missed
      try {
        const messages = await group.fetchMessages({ limit: 100 })
        console.log(`[Module Search] Group "${group.name}": fetchMessages returned ${messages.length} messages`)

        for (const msg of messages) {
          const foundModule = extractModuleNumber(msg.body || '')
          if (foundModule !== null && (moduleNumber === null || foundModule > moduleNumber)) {
            moduleNumber = foundModule
            moduleMessageDate = new Date(msg.timestamp * 1000)
            lastMessagePreview = msg.body?.substring(0, 100) || null
            console.log(`[Module Search] Found higher Module ${foundModule} from ${moduleMessageDate}`)
          }
        }
      } catch (err) {
        console.log(`[Module Search] fetchMessages failed for "${group.name}":`, err)
        // fetchMessages might fail for some groups, that's OK
      }

      groupInfos.push({
        id: group.id._serialized,
        name: group.name,
        participantCount,
        moduleNumber,
        // Use module message date if available, otherwise last message date
        lastMessageDate: moduleMessageDate || lastMessageDate,
        lastMessagePreview
      })
    }

    console.log(`Fetched ${groupInfos.length} groups with details`)
    return groupInfos
  } catch (error) {
    console.error('Error fetching groups with details:', error)
    return []
  }
}

export async function searchContacts(searchTerm: string): Promise<ParticipantInfo[]> {
  if (!state.client || !state.isConnected) {
    return []
  }

  const client = state.client as {
    getContacts: () => Promise<Array<{
      id: { _serialized: string; user: string }
      name?: string
      pushname?: string
      number: string
      isUser: boolean
    }>>
    getContactById: (id: string) => Promise<{
      id: { _serialized: string; user: string }
      name?: string
      pushname?: string
      number: string
    }>
  }

  try {
    const contacts = await client.getContacts()
    const searchLower = searchTerm.toLowerCase()

    const results = contacts
      .filter(contact => {
        if (!contact.isUser) return false
        if (!searchTerm) return true

        const nameMatch = contact.name?.toLowerCase().includes(searchLower)
        const pushNameMatch = contact.pushname?.toLowerCase().includes(searchLower)
        const phoneMatch = contact.number?.includes(searchTerm)

        return nameMatch || pushNameMatch || phoneMatch
      })
      .slice(0, 50)
      .map(contact => ({
        id: contact.id._serialized,
        phone: contact.number || contact.id.user,
        name: contact.name || null,
        pushName: contact.pushname || null,
        isAdmin: false,
        isSuperAdmin: false
      }))

    // For contacts with no name, fetch individually via getContactById (more reliable)
    // then fall back to local database if that still fails
    const unknownContacts = results.filter(c => !c.name && !c.pushName)
    for (const contact of unknownContacts) {
      try {
        const fetched = await client.getContactById(contact.id)
        if (fetched.name || fetched.pushname) {
          contact.name = fetched.name || null
          contact.pushName = fetched.pushname || null
          // Save to local DB for future lookups
          await prisma.contact.upsert({
            where: { id: contact.id },
            update: { phone: contact.phone, name: contact.name, pushName: contact.pushName, lastSynced: new Date() },
            create: { id: contact.id, phone: contact.phone, name: contact.name, pushName: contact.pushName }
          }).catch(() => {})
        }
      } catch {
        // getContactById failed, try local DB
        try {
          const db = await prisma.contact.findUnique({
            where: { id: contact.id },
            select: { name: true, pushName: true }
          })
          if (db?.name || db?.pushName) {
            contact.name = db.name || null
            contact.pushName = db.pushName || null
          }
        } catch {
          // Both failed, will show as Unknown
        }
      }
    }

    // Also search the local database for contacts not found in WhatsApp's getContacts()
    if (searchTerm.length >= 2) {
      try {
        const existingIds = new Set(results.map(r => r.id))
        const dbResults = await prisma.contact.findMany({
          where: {
            OR: [
              { name: { contains: searchTerm } },
              { pushName: { contains: searchTerm } },
              { phone: { contains: searchTerm } },
            ],
            NOT: { id: { in: [...existingIds] } }
          },
          take: 20
        })
        for (const db of dbResults) {
          if (!existingIds.has(db.id)) {
            results.push({
              id: db.id,
              phone: db.phone,
              name: db.name || null,
              pushName: db.pushName || null,
              isAdmin: false,
              isSuperAdmin: false
            })
          }
        }
      } catch {
        // DB search failed, continue with WhatsApp results only
      }
    }

    return results
  } catch (error) {
    console.error('Error searching contacts:', error)
    return []
  }
}

export async function sendPrivateMessage(phone: string, message: string): Promise<void> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    sendMessage: (chatId: string, content: string) => Promise<unknown>
    getChatById: (id: string) => Promise<{ sendSeen: () => Promise<unknown> }>
    getNumberId: (number: string) => Promise<{ _serialized: string } | null>
  }

  const found = await lookupWhatsAppNumber(phone, number => client.getNumberId(number))
  if (!found.registered || !found.jid) {
    throw new Error(`${phone.replace(/\D/g, '') || phone} is not registered on WhatsApp`)
  }
  const chatId = found.jid

  console.log(`Sending private message to ${chatId}`)

  try {
    await client.sendMessage(chatId, message)
    console.log(`Private message sent to ${chatId}`)
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error)
    console.error(`Send private message error to ${chatId}:`, errMsg)

    // "No LID for user" — WhatsApp needs to resolve the user's LID first
    // Force it by getting the chat and retrying
    if (errMsg.includes('No LID') || errMsg.includes('lid')) {
      console.log(`[sendPrivateMessage] No LID error, trying to resolve for ${chatId}...`)
      try {
        // Try getNumberId to force WhatsApp to resolve the contact
        const numberId = await client.getNumberId(phone)
        const resolvedId = numberId?._serialized || chatId

        // Try getChatById to force LID resolution
        try {
          const chat = await client.getChatById(resolvedId)
          await chat.sendSeen().catch(() => {})
        } catch { /* ignore */ }

        // Small delay for LID to propagate
        await new Promise(r => setTimeout(r, 1000))

        // Retry send
        await client.sendMessage(resolvedId, message)
        console.log(`Private message sent to ${resolvedId} (after LID resolve)`)
        return
      } catch (retryError) {
        const retryMsg = retryError instanceof Error ? retryError.message : String(retryError)
        console.error(`[sendPrivateMessage] Retry after LID resolve failed:`, retryMsg)
        throw new Error(retryMsg)
      }
    }

    // Detect detached frame / dead Chromium session — mark as disconnected so next reconnect triggers
    if (isDeadFrameError(errMsg)) {
      console.log('[sendPrivateMessage] Detected dead frame, marking WhatsApp as disconnected for reconnect')
      logWaEvent('send_frame_error', errMsg)
      state.isConnected = false
      fullReconnect().catch(err => console.error('[sendPrivateMessage] Reconnect failed:', err))
    }

    throw new Error(errMsg)
  }
}

// Check if a phone number is registered on WhatsApp
export async function checkWhatsAppNumber(phone: string): Promise<{ registered: boolean; jid?: string }> {
  if (!state.isConnected || !state.client) {
    throw new Error('WhatsApp not connected')
  }
  const client = state.client as { getNumberId: (number: string) => Promise<{ _serialized: string } | null> }
  return lookupWhatsAppNumber(phone, number => client.getNumberId(number))
}

/**
 * Send a document (e.g. PDF) to a group chat
 */
export async function sendDocumentToGroup(
  groupId: string,
  base64Data: string,
  filename: string,
  mimetype: string,
  caption?: string
): Promise<void> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    sendMessage: (chatId: string, content: unknown, options?: Record<string, unknown>) => Promise<unknown>
  }

  console.log(`[WhatsApp] Sending document "${filename}" to group ${groupId}`)

  try {
    const { MessageMedia } = await import('whatsapp-web.js')
    const media = new MessageMedia(mimetype, base64Data, filename)
    await client.sendMessage(groupId, media, {
      caption: caption || undefined,
      sendMediaAsDocument: true,
    })
    console.log(`[WhatsApp] Document "${filename}" sent to group ${groupId}`)
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    console.error(`[WhatsApp] Failed to send document to group ${groupId}:`, errMsg)
    throw new Error(`Failed to send document: ${errMsg}`)
  }
}

/**
 * Send a document (e.g. PDF) to a contact via WhatsApp
 */
export async function sendDocumentToContact(
  phone: string,
  base64Data: string,
  filename: string,
  mimetype: string,
  caption?: string
): Promise<void> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const chatId = phoneToJid(phone)

  const client = state.client as {
    sendMessage: (chatId: string, content: unknown, options?: Record<string, unknown>) => Promise<unknown>
    pupPage?: {
      evaluate: <T>(fn: string) => Promise<T>
    }
  }

  console.log(`[WhatsApp] Sending document "${filename}" to ${chatId}`)

  try {
    const { MessageMedia } = await import('whatsapp-web.js')
    const media = new MessageMedia(mimetype, base64Data, filename)
    await client.sendMessage(chatId, media, {
      caption: caption || undefined,
      sendMediaAsDocument: true,
    })
    console.log(`[WhatsApp] Document "${filename}" sent to ${chatId} via client.sendMessage`)
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    console.error(`[WhatsApp] Failed to send document to ${chatId}:`, errMsg)
    throw new Error(`Failed to send document: ${errMsg}`)
  }
}

// ── Inbox functions ─────────────────────────────────────────────

export async function getAllChats(): Promise<ChatInfo[]> {
  // Return cached if fresh
  if (chatsCache.length > 0 && Date.now() - lastChatSync < CHAT_CACHE_TTL) {
    return chatsCache
  }

  if (!state.client || !state.isConnected) {
    return []
  }

  const client = state.client as {
    getChats: () => Promise<Array<{
      id: { _serialized: string }
      name: string
      isGroup: boolean
      unreadCount: number
      timestamp: number
      lastMessage?: {
        body: string
        timestamp: number
        fromMe: boolean
        type: string
        hasMedia?: boolean
      }
    }>>
  }

  try {
    const chats = await client.getChats()

    const results: ChatInfo[] = chats.map(chat => ({
      id: chat.id._serialized,
      name: chat.name || chat.id._serialized,
      isGroup: chat.isGroup,
      lastMessage: chat.lastMessage ? {
        body: inboxMessageBody(
          chat.lastMessage.body,
          chat.lastMessage.type || 'chat',
          Boolean(chat.lastMessage.hasMedia) || isInboxMediaType(chat.lastMessage.type)
        ),
        timestamp: chat.lastMessage.timestamp,
        fromMe: chat.lastMessage.fromMe
      } : null,
      unreadCount: chat.unreadCount || 0,
      timestamp: chat.timestamp || 0
    }))

    // Sort by most recent timestamp
    results.sort((a, b) => {
      const tA = a.lastMessage?.timestamp || a.timestamp || 0
      const tB = b.lastMessage?.timestamp || b.timestamp || 0
      return tB - tA
    })

    chatsCache = results
    lastChatSync = Date.now()
    console.log(`[getAllChats] Fetched ${results.length} chats`)
    return results
  } catch (error) {
    const errStr = String(error)
    console.error('[getAllChats] Error:', errStr)
    if (isDeadFrameError(errStr)) {
      state.isConnected = false
    }
    return chatsCache // Return stale cache on error
  }
}

export async function getChatMessages(chatId: string, limit = 50): Promise<ChatMessage[]> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    getChatById: (id: string) => Promise<{
      id: { _serialized: string }
      isGroup: boolean
      lastMessage?: {
        id: { id: string; _serialized: string }
        body: string
        timestamp: number
        fromMe: boolean
        author?: string
        type: string
        hasMedia: boolean
        mimetype?: string
        filename?: string
      }
      fetchMessages: (options: { limit: number }) => Promise<Array<{
        id: { id: string; _serialized: string }
        body: string
        timestamp: number
        fromMe: boolean
        author?: string
        type: string
        hasMedia: boolean
        mimetype?: string
        filename?: string
      }>>
    }>
    getContactById: (id: string) => Promise<{
      name?: string
      pushname?: string
    }>
    pupPage?: {
      evaluate: <T>(pageFunction: string) => Promise<T>
    }
  }

  try {
    const chat = await client.getChatById(chatId)
    let messages: Array<{
      id: { id: string; _serialized: string }
      body: string
      timestamp: number
      fromMe: boolean
      author?: string
      type: string
      hasMedia: boolean
      mimetype?: string
      filename?: string
    }> = []
    try {
      messages = await chat.fetchMessages({ limit })
    } catch (fetchErr) {
      // whatsapp-web.js's chat.fetchMessages can throw when the chat's
      // underlying WA Web view isn't ready. Current WA Web builds also removed
      // the internal waitForChatLoading function used by loadEarlierMsgs.
      // Read the messages that are already present in Store.Chat directly so
      // the inbox still shows the conversation instead of only one message.
      console.warn(`[getChatMessages] fetchMessages threw for ${chatId}; reading loaded Store.Chat messages:`, fetchErr)
      if (client.pupPage) {
        try {
          const safeChatId = JSON.stringify(chatId)
          const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)))
          messages = await client.pupPage.evaluate<Array<{
            id: { id: string; _serialized: string }
            body: string
            timestamp: number
            fromMe: boolean
            author?: string
            type: string
            hasMedia: boolean
            mimetype?: string
            filename?: string
          }>>(`(async () => {
            const serialize = (value) => {
              if (!value) return '';
              if (typeof value === 'string') return value;
              return value._serialized || value.$1 ||
                (value.user && value.server ? value.user + '@' + value.server : '');
            };
            const chat = await window.WWebJS?.getChat?.(${safeChatId}, { getAsModel: false }) ||
              (window.Store?.Chat?.getModelsArray?.() || [])
                .find((candidate) => serialize(candidate?.id) === ${safeChatId});
            let models = chat?.msgs?.getModelsArray?.() || [];

            // WhatsApp changed loadEarlierMsgs from (chat, collection) to an
            // options object. The pinned client still uses the old signature,
            // which now throws while trying to read waitForChatLoading. Call
            // the current WA Web API directly and merge each loaded page.
            if (chat && models.length < ${safeLimit}) {
              try {
                const loader = window.require?.('WAWebChatLoadMessages')?.loadEarlierMsgs;
                for (let page = 0; typeof loader === 'function' && page < 10 && models.length < ${safeLimit}; page++) {
                  const loaded = await Promise.race([
                    loader({ chat }),
                    new Promise((resolve) => setTimeout(() => resolve([]), 5000)),
                  ]);
                  if (!Array.isArray(loaded) || loaded.length === 0) break;
                  const seen = new Set(models.map((message) => serialize(message?.id)));
                  models = [
                    ...loaded.filter((message) => !seen.has(serialize(message?.id))),
                    ...models,
                  ];
                }
              } catch (loadErr) {
                console.warn('[Qazi Inbox] Could not load earlier messages', loadErr);
              }
            }

            return models
              .filter((message) => !message?.isNotification)
              .sort((a, b) => Number(a?.t || a?.timestamp || 0) - Number(b?.t || b?.timestamp || 0))
              .slice(-${safeLimit})
              .map((message) => {
                const id = message?.id || {};
                const remote = serialize(id.remote);
                const fromMe = Boolean(id.fromMe ?? message?.fromMe);
                const rawId = String(id.id || message?.id || '');
                const serializedId = serialize(id) || [fromMe, remote, rawId].filter(Boolean).join('_');
                return {
                  id: { id: rawId || serializedId, _serialized: serializedId },
                  body: String(message?.body || message?.caption || ''),
                  timestamp: Number(message?.t || message?.timestamp || 0),
                  fromMe,
                  author: serialize(message?.author) || undefined,
                  type: String(message?.type || 'chat'),
                  hasMedia: Boolean(message?.isMedia || message?.hasMedia) ||
                    ['image', 'video', 'audio', 'ptt', 'document', 'sticker'].includes(String(message?.type || '').toLowerCase()),
                  mimetype: String(message?.mimetype || message?.mediaData?.mimetype || '') || undefined,
                  filename: String(message?.filename || message?.mediaData?.fileName || '') || undefined,
                };
              });
          })()`)
          console.log(`[getChatMessages] Store.Chat fallback returned ${messages.length} messages for ${chatId}`)
        } catch (storeErr) {
          console.warn(`[getChatMessages] Store.Chat fallback failed for ${chatId}:`, storeErr)
        }
      }
    }
    // Fallback: whatsapp-web.js often returns [] (or throws) until WA
    // Web has "opened" a chat. lastMessage is always in memory, so
    // surface that at minimum.
    if (messages.length === 0 && chat.lastMessage) {
      messages = [chat.lastMessage]
    }

    // Batch resolve sender names for group messages
    const senderNames = new Map<string, string>()
    if (chat.isGroup) {
      const authors = new Set<string>()
      for (const msg of messages) {
        if (msg.author && !msg.fromMe) {
          authors.add(msg.author)
        }
      }
      // Resolve in parallel, max 20 at a time
      const authorList = [...authors].slice(0, 50)
      const contactPromises = authorList.map(async (authorId) => {
        try {
          const contact = await client.getContactById(authorId)
          senderNames.set(authorId, contact.pushname || contact.name || authorId.replace('@c.us', ''))
        } catch {
          senderNames.set(authorId, authorId.replace('@c.us', ''))
        }
      })
      await Promise.all(contactPromises)
    }

    // Return in chronological order (oldest first)
    const result: ChatMessage[] = messages
      .map(msg => {
        const id = msg.id._serialized || msg.id.id
        const type = msg.type || 'chat'
        const hasMedia = Boolean(msg.hasMedia) || isInboxMediaType(type)
        if (id && looksLikeEncodedMedia(msg.body || '', type, hasMedia)) {
          inboxMediaFallbacks.set(id, {
            data: String(msg.body).replace(/\s/g, ''),
            mimetype: encodedMediaMimetype(String(msg.body), type, msg.mimetype),
            filename: msg.filename,
          })
          // Keep this emergency cache bounded. It is only for the media
          // currently visible in Inbox history, not a permanent archive.
          while (inboxMediaFallbacks.size > 100) {
            const oldest = inboxMediaFallbacks.keys().next().value
            if (!oldest) break
            inboxMediaFallbacks.delete(oldest)
          }
        }
        return {
          id,
          body: inboxMessageBody(msg.body, type, hasMedia),
          timestamp: msg.timestamp,
          fromMe: msg.fromMe,
          senderName: msg.author ? (senderNames.get(msg.author) || msg.author.replace('@c.us', '')) : null,
          type,
          hasMedia,
          mimetype: msg.mimetype || null,
          filename: msg.filename || null,
        }
      })
      .sort((a, b) => a.timestamp - b.timestamp)

    console.log(`[getChatMessages] Fetched ${result.length} messages for ${chatId}`)
    return result
  } catch (error) {
    const errStr = String(error)
    console.error(`[getChatMessages] Error for ${chatId}:`, errStr)
    if (isDeadFrameError(errStr)) {
      state.isConnected = false
    }
    throw error
  }
}

export function phoneToJid(phone: string): string {
  const cleaned = phone.replace(/[^0-9]/g, '')
  return `${cleaned}@c.us`
}

export function jidToPhone(jid: string): string {
  return jid.replace('@c.us', '').replace('@g.us', '')
}

// Force sync groups - clears cache and fetches fresh data
export async function forceSyncGroups(): Promise<{ success: boolean; groupCount: number; error?: string }> {
  console.log('[forceSyncGroups] Starting force sync...')

  // Clear the cache
  state.groupsCache = []
  state.lastGroupSync = 0

  // If not connected, try to reconnect
  if (!state.isConnected && !state.isConnecting) {
    console.log('[forceSyncGroups] Not connected, attempting to reconnect...')
    try {
      await connectWhatsApp()
      // Wait for connection to establish
      let attempts = 0
      while (!state.isConnected && attempts < 30) {
        await new Promise(resolve => setTimeout(resolve, 1000))
        attempts++
      }
      if (!state.isConnected) {
        return { success: false, groupCount: 0, error: 'Failed to reconnect' }
      }
    } catch (err) {
      return { success: false, groupCount: 0, error: String(err) }
    }
  }

  // Now sync groups
  try {
    await syncGroups()
    return { success: true, groupCount: state.groupsCache.length }
  } catch (err) {
    return { success: false, groupCount: 0, error: String(err) }
  }
}

// Send to an arbitrary WhatsApp chat id as-is (no phone→JID transform).
// For non-phone JIDs like '<lid>@lid' where phoneToJid would produce
// '<lid>@c.us' and silently miss. Used by the inbox POST for chats
// WhatsApp has migrated to Linked IDs.
export async function sendToRawChatId(chatId: string, text: string): Promise<void> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }
  const client = state.client as { sendMessage: (id: string, content: string) => Promise<unknown> }
  try {
    await client.sendMessage(chatId, text)
    console.log(`[sendToRawChatId] sent to ${chatId}`)
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    console.error(`[sendToRawChatId] send to ${chatId} failed:`, errMsg)
    if (isDeadFrameError(errMsg)) {
      logWaEvent('send_frame_error', errMsg)
      state.isConnected = false
    }
    throw err
  }
}

/** Download one WhatsApp attachment on demand for the admin inbox. */
export async function getInboxMessageMedia(messageId: string, timeoutMs = 15_000): Promise<InboxMessageMedia> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    getMessageById: (id: string) => Promise<{
      downloadMedia: () => Promise<{
        data: string
        mimetype: string
        filename?: string
        filesize?: number
      } | undefined>
    } | null>
  }

  const cached = inboxMediaCache.get(messageId)
  if (cached) return cached
  const fallback = inboxMediaFallbacks.get(messageId)

  try {
    const message = await Promise.race([
      client.getMessageById(messageId),
      new Promise<null>((_, reject) =>
        setTimeout(() => reject(new Error('WhatsApp took too long to find the attachment')), Math.min(timeoutMs, 15_000))
      ),
    ])
    if (!message) throw new Error('Message is no longer available in WhatsApp')
    const media = await Promise.race([
      message.downloadMedia(),
      new Promise<undefined>((_, reject) =>
        setTimeout(() => reject(new Error('WhatsApp took too long to download the attachment')), timeoutMs)
      ),
    ])
    if (!media?.data || !media.mimetype) {
      throw new Error('This attachment is no longer available to download')
    }
    inboxMediaCache.set(messageId, media)
    while (inboxMediaCache.size > 50) {
      const oldest = inboxMediaCache.keys().next().value
      if (!oldest) break
      inboxMediaCache.delete(oldest)
    }
    return media
  } catch (error) {
    if (fallback) return fallback
    throw error
  }
}

/** Send an image, video, voice note or document to an exact WhatsApp chat. */
export async function sendMediaToChat(
  chatId: string,
  base64Data: string,
  filename: string,
  mimetype: string,
  caption?: string
): Promise<void> {
  if (!state.client || !state.isConnected) {
    throw new Error('WhatsApp not connected')
  }

  const client = state.client as {
    sendMessage: (id: string, content: unknown, options?: Record<string, unknown>) => Promise<unknown>
    getChatById: (id: string) => Promise<{ sendSeen: () => Promise<unknown> }>
    getNumberId: (number: string) => Promise<{ _serialized: string } | null>
  }
  const { MessageMedia } = await import('whatsapp-web.js')
  const media = new MessageMedia(mimetype, base64Data, filename)
  const options = mediaSendOptions(mimetype, caption)

  try {
    const result = await client.sendMessage(chatId, media, options)
    requireMediaSendResult(result)
    console.log(`[sendMediaToChat] sent ${mimetype} to ${chatId}`)
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)

    // Direct chats can move from phone JIDs to Linked IDs. Resolve and retry
    // exactly like the proven text-message path does.
    if (chatId.endsWith('@c.us') && (errMsg.includes('No LID') || errMsg.toLowerCase().includes('lid'))) {
      const phone = chatId.replace('@c.us', '')
      const numberId = await client.getNumberId(phone)
      const resolvedId = numberId?._serialized || chatId
      try {
        const chat = await client.getChatById(resolvedId)
        await chat.sendSeen().catch(() => {})
      } catch { /* resolving the id is the useful part */ }
      await new Promise(resolve => setTimeout(resolve, 1000))
      const result = await client.sendMessage(resolvedId, media, options)
      requireMediaSendResult(result)
      console.log(`[sendMediaToChat] sent ${mimetype} to ${resolvedId} after LID resolution`)
      return
    }

    if (isDeadFrameError(errMsg)) {
      logWaEvent('send_frame_error', errMsg)
      state.isConnected = false
      fullReconnect().catch(err => console.error('[sendMediaToChat] Reconnect failed:', err))
    }
    throw new Error(errMsg)
  }
}

// Bot-originated outbound. Takes the FULL JID (e.g. '15145551234@c.us' or
// '123456789@lid') so we reply to the exact address the inbound came from —
// deriving one via phoneToJid would produce '<lid>@c.us' for a Linked-ID
// contact and blow up with "No LID for user".
//
// Marks the (jid, text) pair as "ours" *before* calling the underlying send
// so the message_create listener knows not to treat it as an admin manual
// reply. Falls back to unmark on send failure so a retry doesn't get
// double-marked.
export async function sendBotReply(jid: string, text: string, phoneAlias?: string): Promise<void> {
  markBotOutbound(jid, text)
  if (phoneAlias) markBotOutbound(`${phoneAlias}@c.us`, text)
  try {
    if (jid.endsWith('@c.us')) {
      // Route through sendPrivateMessage so we get its LID-resolve retry
      // path for the transitional "No LID" errors on @c.us contacts.
      const phone = jid.replace('@c.us', '')
      await sendPrivateMessage(phone, text)
    } else {
      // @lid (or any other individual-chat suffix) — send the JID as-is.
      await sendToRawChatId(jid, text)
    }
  } catch (err) {
    // Send failed — remove the marker so a subsequent admin manual message
    // with the same content isn't silently swallowed.
    unmarkBotOutbound(jid, text)
    if (phoneAlias) unmarkBotOutbound(`${phoneAlias}@c.us`, text)
    throw err
  }
}
