// Working out what language a piece of text is in, and which way it reads —
// from the text itself, so nobody has to pick a language before they speak.
//
// Pure and dependency-free: the browser uses it to lay text out, the server
// uses it to catch speech that came back in the wrong script.

import type { AgentLanguage } from './types'

/** What the language control can be set to. "auto" follows the person. */
export type LanguageChoice = AgentLanguage | 'auto'

export function isLanguageChoice(value: unknown): value is LanguageChoice {
  return value === 'auto' || value === 'en' || value === 'fr' || value === 'ur' || value === 'ar'
}

const ARABIC_SCRIPT = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g
const DEVANAGARI = /[ऀ-ॿ]/g
const LATIN = /[A-Za-zÀ-ɏ]/g

// Letters Urdu writes that Arabic does not: ٹ پ چ ڈ ڑ ژ ک گ ں ھ ہ ی ے
const URDU_ONLY = /[ٹپچڈڑژکگںھہیے]/

const FRENCH_MARKS = /[àâçéèêëîïôùûüœ]/i
const FRENCH_WORDS =
  /\b(le|la|les|des|une|est|et|pour|avec|dans|sur|pas|que|qui|combien|bonjour|merci|élèves?|groupe|cours|aujourd'hui|demain|s'il)\b/gi

function count(text: string, pattern: RegExp): number {
  return (text.match(pattern) || []).length
}

/**
 * Speech in Urdu regularly comes back written in Hindi's script: the two are
 * one spoken language and the recogniser has to guess which alphabet to use.
 */
export function hasDevanagari(text: string): boolean {
  return count(text, DEVANAGARI) > 0
}

/**
 * Which way a message reads. Decided by what most of its letters are, not by
 * its first character — an Urdu sentence that opens with a group name in
 * Latin letters is still an Urdu sentence.
 */
export function directionOf(text: string): 'rtl' | 'ltr' {
  const rtl = count(text, ARABIC_SCRIPT)
  if (rtl === 0) return 'ltr'
  return rtl >= count(text, LATIN) * 0.5 ? 'rtl' : 'ltr'
}

/** Best guess at the language of a message, or null when there is nothing to go on. */
export function detectLanguage(text: string): AgentLanguage | null {
  const arabic = count(text, ARABIC_SCRIPT)
  const latin = count(text, LATIN)
  // Hindi script is treated as Urdu: same speech, and Urdu is what this
  // school's staff and students speak.
  if (hasDevanagari(text) && count(text, DEVANAGARI) >= latin * 0.5) return 'ur'
  if (arabic === 0 && latin === 0) return null
  if (arabic >= latin * 0.5) return URDU_ONLY.test(text) ? 'ur' : 'ar'
  return FRENCH_MARKS.test(text) || count(text, FRENCH_WORDS) >= 2 ? 'fr' : 'en'
}
