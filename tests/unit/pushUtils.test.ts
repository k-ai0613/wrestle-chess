import { expect, test } from 'vitest'
import type { HexCoord } from '../../src/types'
import { checkLinePush, executePush, getPushMoveCoords, getSelectableMoves, getValidPushDirections } from '../../src/utils/pushUtils'
import { boardOf } from '../support/boards'

// 中央の横一列（r=0 のマス。q は -4 から 4）で、右（q が増える向き）へ押す
const RIGHT = { q: 1, r: 0 }
const row = (...qs: number[]) => qs.map(q => [q, 0])
const pushRight = (black: number[], white: number[], from = 0) => {
  const pieces = boardOf(row(...black), row(...white))
  return { pieces, push: checkLinePush(pieces[from], RIGHT, pieces) }
}
const positions = (moved: Map<string, HexCoord>) => Object.fromEntries([...moved].map(([id, c]) => [id, c.q]))

test('前が空いていれば、1マス進む', () => {
  const { push } = pushRight([0], [])
  expect(push.canPush).toBe(true)
  expect(positions(push.newPositions)).toEqual({ 'black-0': 1 })
  expect(push.pushedOutPieces).toEqual([])
})

test.each([0, 1, 2])('並んだ自分のコマは、どれを選んでも列ごと動く（%i番目を選ぶ）', from => {
  const { push } = pushRight([-1, 0, 1], [], from)
  expect(push.canPush).toBe(true)
  expect(positions(push.newPositions)).toEqual({ 'black-0': 0, 'black-1': 1, 'black-2': 2 })
})

test('離れた自分のコマは一緒に動かない', () => {
  const { push } = pushRight([-3, 0], [])
  expect(positions(push.newPositions)).toEqual({ 'black-0': -2 })
})

test('自分のコマは、1個でも列でも、盤の外へは出られない', () => {
  expect(pushRight([4], []).push.canPush).toBe(false)
  expect(pushRight([3, 4], []).push.canPush).toBe(false)
})

test.each([
  [1, 1, false], [2, 1, true],
  [2, 2, false], [3, 2, true], [1, 2, false],
  [3, 3, false], [4, 3, true], [4, 4, false],
])('自分%i個で相手%i個を押せるか: %s', (mine, theirs, canPush) => {
  const black = Array.from({ length: mine }, (_, i) => i - 4)
  const white = Array.from({ length: theirs }, (_, i) => i - 4 + mine)
  const { push } = pushRight(black, white)
  expect(push.canPush).toBe(canPush)
  expect(push.newPositions.size).toBe(canPush ? mine + theirs : 0)
  expect(push.pushedOutPieces).toEqual([])
})

test('間が空いていれば、押さずに1マス進むだけになる', () => {
  const { push } = pushRight([-1, 0], [2])
  expect(positions(push.newPositions)).toEqual({ 'black-0': 0, 'black-1': 1 })
})

test('押される相手のすぐ後ろに別のコマがあると、押せない', () => {
  expect(pushRight([-2, -1, 1], [0]).push.canPush).toBe(false)
})

test('盤の端の相手を押すと、いちばん外の1個だけが落ちる', () => {
  const { pieces, push } = pushRight([0, 1, 2], [3, 4])
  expect(push.canPush).toBe(true)
  expect(push.pushedOutPieces.map(p => p.id)).toEqual(['white-1'])
  expect(positions(push.newPositions)).toEqual({ 'black-0': 1, 'black-1': 2, 'black-2': 3, 'white-0': 4 })

  const before = structuredClone(pieces)
  const result = executePush(push, pieces)
  expect(result.pushedOutColor).toBe('white')
  expect(result.pieces.map(p => [p.id, p.position.q])).toEqual([['black-0', 1], ['black-1', 2], ['black-2', 3], ['white-0', 4]])
  expect(pieces).toEqual(before)
})

test('落ちるコマが無ければ、落ちた色も無い', () => {
  const { pieces, push } = pushRight([0], [])
  expect(executePush(push, pieces)).toEqual({ pieces: [{ ...pieces[0], position: { q: 1, r: 0 } }], pushedOutColor: null })
})

test('盤の端でも、数で負けていれば押し出せない', () => {
  expect(pushRight([3], [4]).push.canPush).toBe(false)
  expect(pushRight([1, 2], [3, 4]).push.canPush).toBe(false)
})

test('1個だけのコマは、中央なら6方向、盤の角なら3方向へ動ける', () => {
  const [center] = boardOf([[0, 0]], [])
  expect(getValidPushDirections(center, [center])).toHaveLength(6)
  const [corner] = boardOf([[4, 0]], [])
  expect(getPushMoveCoords(corner, [corner])).toEqual([{ q: 4, r: -1 }, { q: 3, r: 0 }, { q: 3, r: 1 }])
})

test('選べる移動先には、自分のコマがあるマスを含めない', () => {
  const pieces = boardOf(row(0, 1), [])
  expect(getPushMoveCoords(pieces[0], pieces)).toContainEqual({ q: 1, r: 0 })
  expect(getSelectableMoves(pieces[0], pieces)).not.toContainEqual({ q: 1, r: 0 })
  expect(getSelectableMoves(pieces[0], pieces)).toHaveLength(5)
})

test('選べる移動先には、押せる相手のコマがあるマスを含める', () => {
  const pieces = boardOf(row(0, 1), row(2))
  expect(getSelectableMoves(pieces[1], pieces)).toContainEqual({ q: 2, r: 0 })
})
