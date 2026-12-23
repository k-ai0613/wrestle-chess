import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { clientNetwork } from '../../server/src/clientAddress'

test('IPv4 は、そのままでも、IPv6 の形で届いても、同じ値になる', async () => {
  await fc.assert(fc.property(fc.ipV4(), ip => {
    expect(clientNetwork(ip)).toBe(ip)
    expect(clientNetwork(`::ffff:${ip}`)).toBe(ip)
  }))
})

// 0 が並ぶ所を持つ IPv6 アドレスと、その書き方の1つ。0 の並びの省略・大文字・先頭の 0・ゾーンの有無が違う
const written = fc.record({
  groups: fc.array(fc.integer({ min: 0, max: 0xffff }), { minLength: 8, maxLength: 8 }),
  from: fc.nat(8), length: fc.nat(8),
  isShortened: fc.boolean(), isPadded: fc.boolean(), isUpper: fc.boolean(), zone: fc.constantFrom('', '%eth0', '%1'),
}).map(({ groups, from, length, isShortened, isPadded, isUpper, zone }) => {
  const address = groups.map((g, i) => (i >= from && i < from + length ? 0 : g))
  const parts = address.map(g => g.toString(16).padStart(isPadded ? 4 : 1, '0'))
  const text = isShortened && from < 8 && length > 0
    ? `${parts.slice(0, from).join(':')}::${parts.slice(from + length).join(':')}`
    : parts.join(':')
  return { address, text: (isUpper ? text.toUpperCase() : text) + zone }
})

test('IPv6 は、どう書いても先頭の64ビットの値になる', async () => {
  await fc.assert(fc.property(written, ({ address, text }) => {
    expect(clientNetwork(text)).toBe(address.slice(0, 4).map(g => g.toString(16)).join(':'))
  }), { numRuns: 1000 })
})

test('どんな値を渡しても、例外を出さずに文字列を返す', async () => {
  await fc.assert(fc.property(fc.oneof(fc.anything(), fc.string({ unit: fc.constantFrom(...'0123456789abcf:.%') })), value => {
    expect(clientNetwork(value)).toMatch(/^(unknown|[\d.]+|[0-9a-f]+(:[0-9a-f]+){3})$/)
  }), { numRuns: 1000 })
})
