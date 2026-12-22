import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { playedGame } from '../support/boards'
test('盤上と盤外のコマの合計は、いつも28個', () => {
  fc.assert(fc.property(playedGame(), states => {
    for (const s of states) expect(s.pieces.length + s.blackPiecesOut + s.whitePiecesOut).toBe(28)
  }))
})
