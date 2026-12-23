import { expect, test } from 'vitest'
import { HEX_DIRECTIONS } from '../../src/types'
import {
  addCoords, coordEquals, coordToKey, generateBoardCells, getDirection, getHexagonPath, getNeighbors,
  hexDistance, hexToPixel, isInLine, isValidCell, keyToCoord,
} from '../../src/utils/hexUtils'

const at = (q: number, r: number) => ({ q, r })
const CELLS = generateBoardCells()

test('盤は61マスで、列ごとに 5・6・7・8・9・8・7・6・5 マス並ぶ', () => {
  expect(CELLS).toHaveLength(61)
  expect(new Set(CELLS.map(coordToKey)).size).toBe(61)
  expect([-4, -3, -2, -1, 0, 1, 2, 3, 4].map(q => CELLS.filter(c => c.q === q).length))
    .toEqual([5, 6, 7, 8, 9, 8, 7, 6, 5])
})

test('座標と文字列は、負の数でも元に戻る', () => {
  expect(coordToKey(at(-3, 4))).toBe('-3,4')
  for (const cell of CELLS) expect(keyToCoord(coordToKey(cell))).toEqual(cell)
})

test('座標の比較と足し算', () => {
  expect(coordEquals(at(1, -2), at(1, -2))).toBe(true)
  expect(coordEquals(at(1, -2), at(1, 2))).toBe(false)
  expect(coordEquals(at(1, -2), at(-1, -2))).toBe(false)
  expect(addCoords(at(1, -2), at(3, 4))).toEqual(at(4, 2))
})

test.each([
  [at(0, 0), at(0, 0), 0],
  [at(0, 0), at(4, -4), 4],
  [at(0, 0), at(2, 1), 3],
  [at(-4, 0), at(4, 0), 8],
  [at(-1, 3), at(2, -2), 5],
])('%o から %o までの距離は %i', (a, b, distance) => {
  expect(hexDistance(a, b)).toBe(distance)
  expect(hexDistance(b, a)).toBe(distance)
})

test('隣のマスは6つで、どれも距離1', () => {
  const neighbors = getNeighbors(at(1, 1))
  expect(new Set(neighbors.map(coordToKey)).size).toBe(6)
  expect(neighbors.every(n => hexDistance(n, at(1, 1)) === 1)).toBe(true)
})

test('盤の中と外を見分ける', () => {
  expect(isValidCell(at(4, -4), CELLS)).toBe(true)
  expect(isValidCell(at(4, 1), CELLS)).toBe(false)
})

test('同じ直線の上にあるときだけ、向きが決まる', () => {
  const from = at(1, -2)
  for (const direction of HEX_DIRECTIONS) {
    const far = at(from.q + direction.q * 3, from.r + direction.r * 3)
    expect(isInLine(from, far)).toBe(true)
    expect(getDirection(from, far)).toEqual(direction)
  }
  expect(isInLine(from, at(2, -1))).toBe(false)
  expect(getDirection(from, at(2, -1))).toBeNull()
  expect(getDirection(at(2, 1), at(2, 1))).toBeNull()
})

test('画面では、隣り合うマスの中心が同じ間隔で、60度ずつ並ぶ', () => {
  const size = 35
  expect(hexToPixel(at(0, 0), size)).toEqual({ x: 0, y: 0 })
  const angles = HEX_DIRECTIONS.map(d => {
    const { x, y } = hexToPixel(d, size)
    expect(Math.hypot(x, y)).toBeCloseTo(size * Math.sqrt(3))
    return Math.round((Math.atan2(y, x) * 180) / Math.PI)
  })
  expect(angles).toEqual([30, -30, -90, -150, 150, 90])
})

test('六角形は、右と左に角がある形で描く', () => {
  const points = getHexagonPath(10).split(' ').map(p => p.split(',').map(Number))
  expect(points).toHaveLength(6)
  for (const [x, y] of points) expect(Math.hypot(x, y)).toBeCloseTo(10)
  expect(points[0][0]).toBeCloseTo(10)
  expect(points[0][1]).toBeCloseTo(0)
  expect(points[3][0]).toBeCloseTo(-10)
})
