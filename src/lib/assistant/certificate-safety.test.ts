import assert from 'node:assert/strict'
import { test } from 'node:test'
import { certificateStudentMatches } from './certificate-safety'

test('certificate actions require both the full name and a complete matching phone', () => {
  const local = { name: 'Amira Bennett', phone: '(514) 555-0147', phoneAlt: '5145550199' }
  assert.equal(certificateStudentMatches({ name: 'AMIRA BENNETT', phone: '+1 514 555 0147' }, local), true)
  assert.equal(certificateStudentMatches({ name: 'Amira Bennett', phone: '5145550199' }, local), true)
  assert.equal(certificateStudentMatches({ name: 'Amira Bennett', phone: '5550147' }, local), false)
  assert.equal(certificateStudentMatches({ name: 'Amira', phone: '5145550147' }, local), false)
  assert.equal(certificateStudentMatches({ name: 'Amira Bennett', phone: '5145550000' }, local), false)
  assert.equal(certificateStudentMatches({ name: 'Amira Bennett', phone: '5145550147' }, null), false)
})
