import { expect, test } from 'vitest'
import { coordToKey } from '../../src/utils/hexUtils'
import { checkLineup } from '../../src/utils/lineupUtils'
import { boardOf, CELLS } from '../support/boards'

// 盤の上で5マスが一直線に並ぶ組み合わせの全部。向きは3つ
const inside = new Set(CELLS.map(coordToKey))
const LINES = CELLS.flatMap(({ q, r }) => [[1, 0], [0, 1], [1, -1]]
  .map(([dq, dr]) => [0, 1, 2, 3, 4].map(n => [q + dq * n, r + dr * n]))
  .filter(line => line.every(([lq, lr]) => inside.has(`${lq},${lr}`))))

test('5個並ぶ75通りをすべて見つけ、どの1個が欠けても並びとみなさない', () => {
  expect(LINES).toHaveLength(75)
  for (const line of LINES) {
    expect(checkLineup(boardOf(line, []), 'black')).toBe(true)
    for (const missing of line) {
      expect(checkLineup(boardOf(line.filter(c => c !== missing), []), 'black')).toBe(false)
    }
  }
})

test('6個以上並んでも勝ち', () => {
  expect(checkLineup(boardOf([-3, -2, -1, 0, 1, 2].map(q => [q, 0]), []), 'black')).toBe(true)
})

test('間に相手のコマや空きがあれば、5個あっても並びとみなさない', () => {
  const split = [-3, -2, 0, 1, 2].map(q => [q, 0])
  expect(checkLineup(boardOf(split, []), 'black')).toBe(false)
  expect(checkLineup(boardOf(split, [[-1, 0]]), 'black')).toBe(false)
})

test('途中で曲がった5個は並びとみなさない', () => {
  expect(checkLineup(boardOf([[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]], []), 'black')).toBe(false)
})

test('相手の並びは、自分の並びに数えない', () => {
  const pieces = boardOf([[0, -4]], [-2, -1, 0, 1, 2].map(q => [q, 0]))
  expect(checkLineup(pieces, 'white')).toBe(true)
  expect(checkLineup(pieces, 'black')).toBe(false)
})
