import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectLanguage, directionOf, hasDevanagari, isLanguageChoice } from './language'

const URDU = 'کیا آپ پچھلی group کے بندے لے سکتے ہیں؟'
const HINDI_SCRIPT = 'क्या आप पिछली group के बंदे ले सकते हैं?'
const ARABIC = 'كم عدد الطلاب في هذه المجموعة؟'

test('Urdu that came back in Hindi script is spotted', () => {
  assert.equal(hasDevanagari(HINDI_SCRIPT), true)
  assert.equal(hasDevanagari(URDU), false)
  assert.equal(hasDevanagari('How many registrations this week?'), false)
})

test('Hindi script is read as Urdu, because the speech is the same', () => {
  assert.equal(detectLanguage(HINDI_SCRIPT), 'ur')
})

test('the four languages are told apart from the text alone', () => {
  assert.equal(detectLanguage(URDU), 'ur')
  assert.equal(detectLanguage(ARABIC), 'ar')
  assert.equal(detectLanguage('How many students are in this group?'), 'en')
  assert.equal(detectLanguage('Combien d’élèves sont dans ce groupe ?'), 'fr')
  assert.equal(detectLanguage('Bonjour, est ce que le cours est pour demain'), 'fr')
  assert.equal(detectLanguage('12345 !!'), null)
})

test('direction follows what most of the message is, not its first character', () => {
  assert.equal(directionOf(URDU), 'rtl')
  assert.equal(directionOf(ARABIC), 'rtl')
  assert.equal(directionOf('Qazi Theory #1126 کل سے شروع ہو گا، فہرست کی تصویر بھیج دیں'), 'rtl')
  assert.equal(directionOf('Qazi Theory #1126, starting Sunday, December 6. Send the photo of the list.'), 'ltr')
  // Hindi script reads left to right; it must not inherit a right-to-left layout.
  assert.equal(directionOf(HINDI_SCRIPT), 'ltr')
  assert.equal(directionOf('Sent. Ahmed (احمد) got the message on WhatsApp.'), 'ltr')
})

test('the language control accepts auto and the four languages only', () => {
  for (const value of ['auto', 'en', 'fr', 'ur', 'ar']) assert.equal(isLanguageChoice(value), true)
  for (const value of ['hi', '', null, undefined, 'AUTO']) assert.equal(isLanguageChoice(value), false)
})
