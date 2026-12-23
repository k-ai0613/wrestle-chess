import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Difficulty, Piece } from '../../src/types'
import { getBestMove } from '../../src/utils/aiUtils'
import { boardOf } from '../support/boards'

const row = (r: number, ...qs: number[]) => qs.map(q => [q, r])
const RIGHT = { q: 1, r: 0 }
const SEARCHING: Difficulty[] = ['normal', 'hard', 'expert']

// 白は (2,0)(3,0) から右へ押すと、端の黒 (4,0) を落とせる
const PUSH_OUT = boardOf([[4, 0], ...row(-4, 0, 1, 2, 3, 4), ...row(-3, 0, 1, 2)], [...row(0, 2, 3), ...row(4, -4, -3, -2, -1, 0), ...row(3, -3, -2)])
const isPushOut = (move: ReturnType<typeof getBestMove>, pieces: Piece[]) => {
  const piece = pieces.find(p => p.id === move?.pieceId)
  return piece?.position.r === 0 && move?.direction.q === RIGHT.q && move.direction.r === RIGHT.r
}

afterEach(() => vi.restoreAllMocks())

test.each<Difficulty>(['easy', ...SEARCHING])('%s: 動かせるコマが無ければ手を返さない', difficulty => {
  expect(getBestMove([], 'white', difficulty)).toBeNull()
  expect(getBestMove(boardOf([[3, 0], [4, -1], [3, 1]], [[4, 0]]), 'white', difficulty)).toBeNull()
})

describe('かんたん', () => {
  const withRandom = (...values: number[]) => {
    const random = vi.spyOn(Math, 'random')
    for (const value of values) random.mockReturnValueOnce(value)
  }

  test('半分の確率で、押し出せる手を選ぶ', () => {
    withRandom(0.51, 0)
    expect(isPushOut(getBestMove(PUSH_OUT, 'white', 'easy'), PUSH_OUT)).toBe(true)
  })

  test('残りの半分では、全部の手から選ぶ', () => {
    withRandom(0.5, 0.999)
    const move = getBestMove(PUSH_OUT, 'white', 'easy')
    expect(move).not.toBeNull()
    expect(isPushOut(move, PUSH_OUT)).toBe(false)
  })

  test('整列では、5個並ぶ手を有力な手とみなす', () => {
    const pieces = boardOf([[4, -4]], [...row(0, -2, -1, 0, 1), [2, 1]])
    withRandom(0.51, 0)
    expect(getBestMove(pieces, 'white', 'easy', 'lineup')).toEqual({ pieceId: 'white-4', direction: { q: 0, r: -1 } })
  })
})

test.each(SEARCHING)('%s: 6個目を押し出せるなら、必ず押し出して勝つ', difficulty => {
  // 黒は残り9個。1個落とすと8個になり、白の勝ち
  const pieces = boardOf([[4, 0], ...row(-4, 0, 1, 2, 3, 4), ...row(-3, 0, 1, 2)], [...row(0, 2, 3), ...row(4, -4, -3, -2, -1)])
  expect(pieces.filter(p => p.color === 'black')).toHaveLength(9)
  for (let n = 0; n < 5; n++) expect(isPushOut(getBestMove(pieces, 'white', difficulty), pieces)).toBe(true)
})

test.each(SEARCHING)('%s: 次に相手が5個並べるなら、並べさせない', difficulty => {
  // 黒は (2,1) から (2,0) へ動くと5個並ぶ。白が防げる手は、(2,0) をふさぐことだけ
  const pieces = boardOf([...row(0, -2, -1, 0, 1), [2, 1]], [[3, -1], [-4, 4]])
  const move = getBestMove(pieces, 'white', difficulty, 'lineup')
  expect(move).toEqual({ pieceId: 'white-0', direction: { q: -1, r: 1 } })
})

describe('制限時間', () => {
  // 黒が10個いるので、1個落としても勝ちにはならず、2手先を読もうとする
  const NOT_WINNING = boardOf(
    [[4, 0], ...row(-4, 0, 1, 2, 3, 4), ...row(-3, 0, 1, 2, 3)],
    [...row(0, 2, 3), ...row(4, -4, -3, -2, -1, 0), ...row(3, -3, -2)]
  )

  test('時間が無くなったら読むのをやめ、読み終えた深さの手を返す', () => {
    // 読み始めは0で、次に見たときは制限時間を過ぎている時計
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000).mockReturnValueOnce(0)
    expect(isPushOut(getBestMove(NOT_WINNING, 'white', 'expert'), NOT_WINNING)).toBe(true)
    expect(now).toHaveBeenCalledTimes(2)
  })

  test('時間切れでない失敗は、隠さずに伝える', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => { throw new Error('boom') }).mockReturnValueOnce(0)
    expect(() => getBestMove(NOT_WINNING, 'white', 'normal')).toThrow('boom')
  })
})

test('CPU は黒としても同じように指せる', () => {
  const swapped = PUSH_OUT.map((p): Piece => ({ ...p, color: p.color === 'black' ? 'white' : 'black' }))
  expect(isPushOut(getBestMove(swapped, 'black', 'normal'), swapped)).toBe(true)
})
