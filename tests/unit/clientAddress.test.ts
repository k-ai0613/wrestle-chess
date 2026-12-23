import { expect, test } from 'vitest'
import { clientNetwork, UNKNOWN_CLIENT } from '../../server/src/clientAddress'

test.each([
  ['203.0.113.7', '203.0.113.7'],
  [' 203.0.113.7 ', '203.0.113.7'],
  ['::ffff:203.0.113.7', '203.0.113.7'],
  ['::FFFF:203.0.113.7', '203.0.113.7'],
])('IPv4 はアドレスごとに数える: %s', (address, network) => {
  expect(clientNetwork(address)).toBe(network)
})

test.each([
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
  ['2001:0DB8:0001:0002::1', '2001:db8:1:2'],
  ['2001:db8::1', '2001:db8:0:0'],
  ['2001:db8:1:2::', '2001:db8:1:2'],
  ['::1', '0:0:0:0'],
  ['fe80::1%eth0', 'fe80:0:0:0'],
])('IPv6 は先頭の4区切りでまとめる: %s', (address, network) => {
  expect(clientNetwork(address)).toBe(network)
})

test.each([
  undefined, null, 42, ['203.0.113.7'], '', 'localhost', '203.0.113', '203.0.113.7, 198.51.100.1',
  '::ffff:999.0.0.1', '::ffff:203.0.113.7x', 'x::ffff:203.0.113.7', '2001:db8:::1',
])('アドレスと読めない値は、分からない接続元としてまとめる: %o', address => {
  expect(clientNetwork(address)).toBe(UNKNOWN_CLIENT)
})
