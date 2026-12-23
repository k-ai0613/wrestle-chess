import { beforeEach, describe, expect, test, vi } from 'vitest'
import { isSeatUnsure, useOnlineStore } from '../../src/store/onlineStore'

describe('対戦サーバーの有無', () => {
  beforeEach(() => {
    vi.resetModules()
  })
  const isOnlineAvailable = async () => (await import('../../src/services/socket')).isOnlineAvailable

  test.each([
    ['本番で接続先がある', false, 'https://example.test', true],
    ['本番で接続先が無い', false, '', false],
    ['開発中は、無くても手元のサーバーを使う', true, '', true],
  ])('%s', async (_name, isDev, url, expected) => {
    vi.stubEnv('DEV', isDev)
    vi.stubEnv('VITE_SERVER_URL', url)
    expect(await isOnlineAvailable()).toBe(expected)
  })
})

test('接続がまだ無ければ、つなぎ直しは何もせず、退室は届いていないと答える', async () => {
  const { leaveRoom, reconnect } = await import('../../src/services/socket')
  expect(reconnect).not.toThrow()
  expect(await leaveRoom()).toBe(false)
})

describe('onlineStore', () => {
  test('一部だけを書き換え、reset で全部が最初に戻る', () => {
    const away = { connected: false, left: false }
    const nowhere = {
      roomId: null, token: null, playerColor: null, connected: false, seats: { black: away, white: away },
      rematch: [], turnEndsAt: null, sending: false, failed: null,
    }
    const { update, reset } = useOnlineStore.getState()
    expect(useOnlineStore.getState()).toEqual({ ...nowhere, update, reset })
    update({ roomId: 'ABC234', rematch: ['black'], failed: 'move' })
    expect(useOnlineStore.getState()).toEqual({ ...nowhere, roomId: 'ABC234', rematch: ['black'], failed: 'move', update, reset })
    reset()
    expect(useOnlineStore.getState()).toEqual({ ...nowhere, update, reset })
  })

  test.each([
    ['spectator', 'token', true],
    ['spectator', null, false],
    ['white', 'token', false],
    [null, null, false],
  ] as const)('席に着けたか分からないのは、合言葉を持つ観戦者だけ（%s, %s）', (playerColor, token, expected) => {
    expect(isSeatUnsure({ playerColor, token })).toBe(expected)
  })
})
