import { describe, expect, test } from 'vitest'
import type { GameMode, GameState, HexCoord, Piece } from '../../src/types'
import { applyMove, createInitialGameState, createInitialPieces, isValidBoardPosition } from '../../src/utils/gameRules'
import { boardOf } from '../support/boards'

const at = (q: number, r: number): HexCoord => ({ q, r })
const stateOf = (pieces: Piece[], extra: Partial<GameState> = {}): GameState =>
  ({ ...createInitialGameState('wrestle'), pieces, ...extra })
const row = (r: number, ...qs: number[]) => qs.map(q => [q, r])

describe('初期配置', () => {
  test.each<GameMode>(['wrestle', 'lineup'])('%s は黒白14個ずつで、盤の中心について対称', mode => {
    const pieces = createInitialPieces(mode)
    const cells = (color: string) => pieces.filter(p => p.color === color).map(p => p.position)
    expect(cells('black')).toHaveLength(14)
    expect(cells('white')).toEqual(cells('black').map(c => at(0 - c.q, 0 - c.r)))
    expect(new Set(pieces.map(p => p.id)).size).toBe(28)
  })

  test('押し出しモードは、手前から 5・6・3 個並ぶ', () => {
    const rows = createInitialPieces().filter(p => p.color === 'black').map(p => p.position.r)
    expect([-4, -3, -2].map(r => rows.filter(x => x === r).length)).toEqual([5, 6, 3])
  })

  test('何も指定しなければ押し出しモードの黒番で、決着も選択も無い', () => {
    expect(createInitialGameState()).toEqual({
      pieces: createInitialPieces('wrestle'), currentTurn: 'black', blackPiecesOut: 0, whitePiecesOut: 0,
      gameMode: 'wrestle', playMode: 'local', difficulty: 'normal',
      winner: null, endReason: null, movesSincePushOut: 0, lastMoved: [], selectedPieceIds: [],
    })
    expect(createInitialGameState('lineup', 'white')).toMatchObject({ gameMode: 'lineup', currentTurn: 'white' })
  })
})

test('盤の中は、中心から4マスまで', () => {
  expect(isValidBoardPosition(at(4, -4))).toBe(true)
  expect(isValidBoardPosition(at(4, 1))).toBe(false)
  expect(isValidBoardPosition(at(0, 5))).toBe(false)
})

describe('指せない手', () => {
  const state = stateOf(boardOf([[0, 0], [4, 0]], [[1, 0], [-3, 0]]))

  test.each<[string, string, HexCoord]>([
    ['存在しないコマ', 'black-9', at(0, 1)],
    ['相手のコマ', 'white-1', at(-2, 0)],
    ['今いるマス', 'black-0', at(0, 0)],
    ['2マス先', 'black-0', at(0, 2)],
    ['隣でも直線でもないマス', 'black-0', at(1, 1)],
    ['盤の外', 'black-1', at(5, 0)],
    ['数で勝てない相手のいるマス', 'black-0', at(1, 0)],
  ])('%s', (_, id, to) => {
    expect(applyMove(state, id, to)).toBeNull()
  })

  test('決着した後', () => {
    expect(applyMove(state, 'black-0', at(0, 1))).not.toBeNull()
    for (const winner of ['black', 'white', 'draw'] as const) {
      expect(applyMove({ ...state, winner }, 'black-0', at(0, 1))).toBeNull()
    }
  })
})

test('指すと、相手の番になり、手数が1つ増え、動いたマスが分かる', () => {
  const state = stateOf(boardOf(row(0, 0, 1), [[-4, 4]]), { movesSincePushOut: 7 })
  const next = applyMove(state, 'black-0', at(1, 0))!
  expect(next).toMatchObject({ currentTurn: 'white', movesSincePushOut: 8, winner: null, endReason: null, gameMode: 'wrestle' })
  expect(next.lastMoved).toHaveLength(3)
  expect(next.lastMoved).toEqual(expect.arrayContaining([at(0, 0), at(1, 0), at(2, 0)]))
})

describe('押し出しモードの勝ち', () => {
  const edge = boardOf(row(0, 2, 3), [[4, 0], [-4, 4]])
  const edgeForWhite = boardOf([[4, 0], [-4, 4]], row(0, 2, 3))

  test('5個目を押し出しても続き、6個目で勝つ', () => {
    expect(applyMove(stateOf(edge, { whitePiecesOut: 4 }), 'black-1', at(4, 0)))
      .toMatchObject({ whitePiecesOut: 5, blackPiecesOut: 0, winner: null })
    expect(applyMove(stateOf(edge, { whitePiecesOut: 5 }), 'black-1', at(4, 0)))
      .toMatchObject({ whitePiecesOut: 6, blackPiecesOut: 0, winner: 'black', endReason: null })
  })

  test('白も同じ条件で勝つ', () => {
    const state = (blackPiecesOut: number) => stateOf(edgeForWhite, { currentTurn: 'white', blackPiecesOut })
    expect(applyMove(state(4), 'white-1', at(4, 0))).toMatchObject({ blackPiecesOut: 5, winner: null })
    expect(applyMove(state(5), 'white-1', at(4, 0))).toMatchObject({ blackPiecesOut: 6, winner: 'white', endReason: null })
  })

  test('5個並んでも勝ちにはならない', () => {
    const state = stateOf(boardOf([...row(0, -2, -1, 0, 1), [2, 1]], [[-4, 4]]))
    expect(applyMove(state, 'black-4', at(2, 0))).toMatchObject({ winner: null })
  })
})

describe('整列モードの勝ち', () => {
  test('5個並べた人が勝つ', () => {
    const state = stateOf(boardOf([...row(0, -2, -1, 0, 1), [2, 1]], [[-4, 4]]), { gameMode: 'lineup' })
    expect(applyMove(state, 'black-4', at(2, 0))).toMatchObject({ winner: 'black', endReason: null })
  })

  // 黒が (0,-2)(0,-1) から下へ押すと、白が (0,0) から (0,1) へ動き、白の横一列がつながる
  const whiteLine = [[0, 0], ...row(1, -3, -2, -1, 1)]

  test('相手を押して、相手の5個を並べてしまうと、相手の勝ちになる', () => {
    const state = stateOf(boardOf([[0, -2], [0, -1]], whiteLine), { gameMode: 'lineup' })
    expect(applyMove(state, 'black-1', at(0, 0))).toMatchObject({ winner: 'white', endReason: null })
  })

  test('同時に両者が5個並んだら、動かした側の勝ちになる', () => {
    const state = stateOf(boardOf([[0, -2], [0, -1], ...row(0, 1, 2, 3, 4)], whiteLine), { gameMode: 'lineup' })
    expect(applyMove(state, 'black-1', at(0, 0))).toMatchObject({ winner: 'black' })
  })

  test('6個押し出しても勝ちにはならない', () => {
    const state = stateOf(boardOf(row(0, 2, 3), [[4, 0], [-4, 4]]), { gameMode: 'lineup', whitePiecesOut: 5 })
    expect(applyMove(state, 'black-1', at(4, 0))).toMatchObject({ whitePiecesOut: 6, winner: null })
  })
})

describe('引き分け', () => {
  const quiet = boardOf([[0, 0]], [[-4, 4]])

  test.each<GameMode>(['wrestle', 'lineup'])('%s: 押し出しの無い手が149手では続き、150手で引き分けになる', gameMode => {
    expect(applyMove(stateOf(quiet, { gameMode, movesSincePushOut: 148 }), 'black-0', at(1, 0)))
      .toMatchObject({ movesSincePushOut: 149, winner: null, endReason: null })
    expect(applyMove(stateOf(quiet, { gameMode, movesSincePushOut: 149 }), 'black-0', at(1, 0)))
      .toMatchObject({ movesSincePushOut: 150, winner: 'draw', endReason: 'noProgress' })
  })

  test('150手目で押し出せば、数え直して続く', () => {
    const state = stateOf(boardOf(row(0, 2, 3), [[4, 0], [-4, 4]]), { movesSincePushOut: 149 })
    expect(applyMove(state, 'black-1', at(4, 0))).toMatchObject({ movesSincePushOut: 0, winner: null })
  })

  test('150手目で5個並べば、引き分けにせず勝ちにする', () => {
    const state = stateOf(boardOf([...row(0, -2, -1, 0, 1), [2, 1]], [[-4, 4]]), { gameMode: 'lineup', movesSincePushOut: 149 })
    expect(applyMove(state, 'black-4', at(2, 0))).toMatchObject({ winner: 'black', endReason: null })
  })

  // 白は盤の角 (4,0) にいて、隣の3マスを黒にふさがれると動けない
  test.each<GameMode>(['wrestle', 'lineup'])('%s: 次の人のコマがどれも動けなければ引き分けになる', gameMode => {
    const state = stateOf(boardOf([[2, 0], [4, -1], [3, 1]], [[4, 0]]), { gameMode })
    expect(applyMove(state, 'black-0', at(3, 0))).toMatchObject({ winner: 'draw', endReason: 'noMoves' })
  })

  test('動けるコマが1個でも残っていれば続く', () => {
    const state = stateOf(boardOf([[2, 0], [4, -1], [3, 1]], [[4, 0], [-4, 4]]))
    expect(applyMove(state, 'black-0', at(3, 0))).toMatchObject({ winner: null, endReason: null })
  })
})
