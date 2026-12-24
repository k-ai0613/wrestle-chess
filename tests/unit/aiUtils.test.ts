import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Difficulty, Piece } from '../../src/types'
import { getBestMove } from '../../src/utils/aiUtils'
import { createInitialPieces } from '../../src/utils/gameRules'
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

  test('整列でも、押し出せる手を有力な手とみなす', () => {
    const pieces = boardOf([[4, 0]], row(0, 2, 3))
    withRandom(0.51, 0)
    expect(isPushOut(getBestMove(pieces, 'white', 'easy', 'lineup'), pieces)).toBe(true)
  })

  test('整列では、5個並ぶ手を有力な手とみなす', () => {
    const pieces = boardOf([[4, -4]], [...row(0, -2, -1, 0, 1), [2, 1]])
    withRandom(0.51, 0)
    const makesFive = { pieceId: 'white-4', direction: { q: 0, r: -1 } }
    expect(getBestMove(pieces, 'white', 'easy', 'lineup')).toEqual(makesFive)

    // 押し出しでは特別扱いせず、有力な手が無いときと同じく、全部の手から選ぶ
    withRandom(0.51, 0)
    const move = getBestMove(pieces, 'white', 'easy', 'wrestle')
    expect(move).not.toBeNull()
    expect(move).not.toEqual(makesFive)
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

test.each(SEARCHING)('%s: 押して両方の5個が同時に並ぶ手は、自分の勝ちなので選ぶ', difficulty => {
  // 白が (0,3)(0,2) から上へ押すと、(0,1) の黒が (0,0) へ動き、白も黒も5個並ぶ
  const pieces = boardOf([...row(0, -2, -1, 1, 2), [0, 1]], [...row(1, -2, -1, 1, 2), [0, 2], [0, 3]])
  expect(getBestMove(pieces, 'white', difficulty, 'lineup')).toEqual({ pieceId: 'white-5', direction: { q: 0, r: -1 } })
})

test.each(SEARCHING)('%s: どう指しても負けるときも、押して相手の5個を並べてしまう手は選ばない', difficulty => {
  // 黒は次に (-1,1) を (-1,0) へ動かすと5個並ぶ。白はそれを防げないが、下から押し上げると、その場で並べてしまう
  const pieces = boardOf([...row(0, 0, 1, 2, 3), [-1, 1]], [[-1, 2], [-1, 3]])
  const random = vi.spyOn(Math, 'random')
  for (let n = 0; n < 12; n++) { // 同じ点の手が並んでいたら、端から順に選ばせる
    random.mockReturnValue(n / 12)
    expect(getBestMove(pieces, 'white', difficulty, 'lineup')).not.toEqual({ pieceId: 'white-1', direction: { q: 0, r: -1 } })
  }
})

describe('先を読む長さ', () => {
  beforeEach(() => void vi.spyOn(performance, 'now').mockReturnValue(0)) // 時間切れにしない

  test('負けが避けられないときは、すぐに負ける手でなく、いちばん長く粘れる手を選ぶ', () => {
    // 黒は (2,1) を (2,0) へ動かすと5個並ぶ。そこをふさいでも、(-3,2) が2手で (-3,0) に着く
    const lineup = boardOf([...row(0, -2, -1, 0, 1), [2, 1], [-3, 2]], [[3, -1], [4, -4]])
    expect(getBestMove(lineup, 'white', 'expert', 'lineup')).toEqual({ pieceId: 'white-0', direction: { q: -1, r: 1 } })

    // 白は残り9個で、次に (-4,0) を落とされると負け。逃がしても、黒が (1,0) を (2,0) へ動かすと2か所を同時に狙われる
    const wrestle = boardOf(
      [[-3, 0], [-2, 0], [3, 0], [3, -1], [1, 0], ...row(4, -4, -3, -2), ...row(3, -4, -3)],
      [[-4, 0], [4, 0], [4, -2], ...row(-3, 0, 1, 2), ...row(-2, 0, 1), [0, -1]]
    )
    expect(getBestMove(wrestle, 'white', 'expert')).toMatchObject({ pieceId: 'white-0' })
  })

  test('負けているときは、引き分けまで読める所に来たら、押し出すより引き分けを選ぶ', () => {
    // 白は残り9個、黒は12個。白は (4,0) の黒を押し出せて、黒に押し出せるコマは無い
    const behind = boardOf(
      [[4, 0], ...row(-4, 0, 1, 2, 3, 4), ...row(-3, -1, 0, 1, 2, 3), [0, -2]],
      [...row(0, 2, 3), ...row(4, -4, -3, -2, -1, 0), ...row(3, -3, -2)]
    )
    const pushesOut = (difficulty: Difficulty, quiet: number) => isPushOut(getBestMove(behind, 'white', difficulty, 'wrestle', quiet), behind)
    expect(pushesOut('normal', 147)).toBe(true) // 2手先では、まだ引き分け（150手）に届かない
    expect(pushesOut('normal', 148)).toBe(false)
    expect(pushesOut('hard', 147)).toBe(false)
  })
})

describe('制限時間', () => {
  // 黒が10個いるので、1個落としても勝ちにはならず、2手先を読もうとする
  const NOT_WINNING = boardOf(
    [[4, 0], ...row(-4, 0, 1, 2, 3, 4), ...row(-3, 0, 1, 2, 3)],
    [...row(0, 2, 3), ...row(4, -4, -3, -2, -1, 0), ...row(3, -3, -2)]
  )

  // 白が落とせる黒は (-4,0) と (4,-4)。1手先だけなら (4,-4) を落とすほうがよいが、(4,-2)(4,-3) に落とし返されて負ける
  const TEMPTING = boardOf(
    [[-4, 0], [4, -4], [4, -3], [4, -2], ...row(4, -3, -2, -1, 0), ...row(3, -1, 0)],
    [...row(0, -3, -2), ...row(-4, 2, 3), [0, -1], [-1, -1], [1, -2], [0, -2], [-1, -2]]
  )
  const choose = (difficulty: Difficulty) => {
    const move = getBestMove(TEMPTING, 'white', difficulty)!
    return { from: TEMPTING.find(p => p.id === move.pieceId)!.position, direction: move.direction }
  }
  const BAIT = { from: { q: 2, r: -4 }, direction: RIGHT }

  test('考え始めて0.6秒ではまだやめず、落とし返されて負ける手は選ばない', () => {
    vi.spyOn(performance, 'now').mockReturnValue(600).mockReturnValueOnce(0)
    expect(choose('normal')).not.toEqual(BAIT)
  })

  test('時間が無くなったらすぐに読むのをやめ、読み終えた深さで選ぶ。読みかけの深さの点は使わない', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 100)) // 見るたびに0.1秒進む時計。2手先の途中で0.7秒を過ぎる
    expect(choose('expert')).toEqual(BAIT)
    expect(now).toBeLessThanOrEqual(1_000)
  })

  test('時間切れでない失敗は、隠さずに伝える', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => { throw new Error('boom') }).mockReturnValueOnce(0)
    expect(() => getBestMove(NOT_WINNING, 'white', 'normal')).toThrow('boom')
  })
})

test('同じ点の手が並んだら、いつも同じ手にはしない', () => {
  const pieces = createInitialPieces('wrestle') // 左右が同じ形なので、同じ点の手がある
  const pick = (value: number) => {
    vi.spyOn(Math, 'random').mockReturnValue(value)
    return getBestMove(pieces, 'black', 'normal')
  }
  expect(pick(0)).not.toEqual(pick(0.999))
})

test('CPU は黒としても同じように指せる', () => {
  const swapped = PUSH_OUT.map((p): Piece => ({ ...p, color: p.color === 'black' ? 'white' : 'black' }))
  expect(isPushOut(getBestMove(swapped, 'black', 'normal'), swapped)).toBe(true)
})
