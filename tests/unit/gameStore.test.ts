import { beforeEach, describe, expect, test, vi } from 'vitest'
import { useGameStore } from '../../src/store/gameStore'
import { getBestMove } from '../../src/utils/aiUtils'
import { createInitialGameState, createInitialPieces } from '../../src/utils/gameRules'

vi.mock('../../src/utils/aiUtils', async original => {
  const actual = await original<typeof import('../../src/utils/aiUtils')>()
  return { ...actual, getBestMove: vi.fn(actual.getBestMove) }
})

const store = () => useGameStore.getState()
const blackFront = 'black-13' // (2,-2)。(2,-1) へ動ける
const whiteFront = 'white-13' // (-2,2)

beforeEach(() => {
  vi.mocked(getBestMove).mockClear()
  useGameStore.setState(createInitialGameState())
})

test('開いた直後は、押し出しモードの初期配置で、黒の番', () => {
  expect(useGameStore.getInitialState()).toMatchObject({ ...createInitialGameState(), gameMode: 'wrestle', pieces: createInitialPieces('wrestle') })
})

describe('コマの選択', () => {
  test('手番の色のコマだけを選べて、選び直すと入れ替わる', () => {
    store().selectPiece(whiteFront)
    expect(store().selectedPieceIds).toEqual([])
    store().selectPiece('black-0')
    store().selectPiece(blackFront)
    expect(store().selectedPieceIds).toEqual([blackFront])
    expect(store().getSelectedPieces().map(p => p.id)).toEqual([blackFront])
    store().clearSelection()
    expect(store().selectedPieceIds).toEqual([])
  })

  test('存在しないコマや、形の違う指定は無視する', () => {
    for (const id of ['black-99', 'black', '', 42]) store().selectPiece(id as string)
    expect(store().selectedPieceIds).toEqual([])
  })

  test('決着した後と、CPU の番の間は選べない', () => {
    useGameStore.setState({ winner: 'black' })
    store().selectPiece(blackFront)
    expect(store().selectedPieceIds).toEqual([])

    useGameStore.setState({ winner: null, playMode: 'cpu', currentTurn: 'white' })
    store().selectPiece(whiteFront)
    expect(store().selectedPieceIds).toEqual([])
    useGameStore.setState({ currentTurn: 'black' })
    store().selectPiece(blackFront)
    expect(store().selectedPieceIds).toEqual([blackFront])
    useGameStore.setState({ currentTurn: 'white', selectedPieceIds: [] })

    useGameStore.setState({ playMode: 'local' })
    store().selectPiece(whiteFront)
    expect(store().selectedPieceIds).toEqual([whiteFront])
  })

  test('選んだコマの移動先が分かる。選んでいなければ空', () => {
    expect(store().getValidMoves()).toEqual([])
    store().selectPiece(blackFront)
    expect(store().getValidMoves()).toEqual(expect.arrayContaining([{ q: 2, r: -1 }, { q: 1, r: -1 }]))
    useGameStore.setState({ selectedPieceIds: ['black-99'] })
    expect(store().getValidMoves()).toEqual([])
  })
})

describe('着手', () => {
  test('選んだコマを動かすと、選択が消えて相手の番になる', () => {
    store().selectPiece(blackFront)
    store().movePieces({ q: 2, r: -1 })
    expect(store()).toMatchObject({ currentTurn: 'white', selectedPieceIds: [], movesSincePushOut: 1 })
    expect(store().getPieceAt({ q: 2, r: -1 })?.id).toBe(blackFront)
    expect(store().getPieceAt({ q: 2, r: -2 })?.id).not.toBe(blackFront)
  })

  test('選んでいないときと、動かせないマスへは、何も変わらない', () => {
    const { pieces } = store()
    store().movePieces({ q: 2, r: -1 })
    store().selectPiece(blackFront)
    store().movePieces({ q: 0, r: 0 })
    expect(store()).toMatchObject({ pieces, currentTurn: 'black', selectedPieceIds: [blackFront] })
  })
})

describe('CPU の着手', () => {
  test('白の番に、対局の設定どおりに考えて1手指す', () => {
    useGameStore.setState({ ...createInitialGameState('lineup', 'white'), difficulty: 'hard', movesSincePushOut: 12, selectedPieceIds: ['black-0'] })
    const { pieces } = store()
    store().makeCpuMove()
    expect(getBestMove).toHaveBeenCalledExactlyOnceWith(pieces, 'white', 'hard', 'lineup', 12)
    expect(store()).toMatchObject({ currentTurn: 'black', movesSincePushOut: 13, selectedPieceIds: [] })
    expect(store().pieces).not.toEqual(pieces)
  })

  test('黒の番と、決着した後は指さない', () => {
    store().makeCpuMove()
    useGameStore.setState({ currentTurn: 'white', winner: 'draw' })
    store().makeCpuMove()
    expect(getBestMove).not.toHaveBeenCalled()
    expect(store().pieces).toEqual(createInitialPieces())
  })

  test('指せる手が無いか、手が読めなければ、盤を変えない', () => {
    useGameStore.setState({ currentTurn: 'white' })
    const direction = { q: 0, r: -1 }
    for (const move of [null, { pieceId: 'white-99', direction }, { pieceId: whiteFront, direction: { q: 3, r: 3 } }]) {
      vi.mocked(getBestMove).mockReturnValueOnce(move)
      store().makeCpuMove()
      expect(store()).toMatchObject({ currentTurn: 'white', pieces: createInitialPieces() })
    }
  })
})

describe('対局の始め直し', () => {
  const finished = { currentTurn: 'white', blackPiecesOut: 6, whitePiecesOut: 2, winner: 'white', endReason: 'resign', movesSincePushOut: 9, lastMoved: [{ q: 0, r: 0 }], selectedPieceIds: ['black-0'], pieces: [] } as const
  const fresh = { currentTurn: 'black', blackPiecesOut: 0, whitePiecesOut: 0, winner: null, endReason: null, movesSincePushOut: 0, lastMoved: [], selectedPieceIds: [] }

  beforeEach(() => useGameStore.setState({ ...finished, pieces: [], lastMoved: [...finished.lastMoved], selectedPieceIds: ['black-0'], gameMode: 'lineup', playMode: 'cpu', difficulty: 'expert' }))

  test('リセットは、モード・相手・難しさをそのままに、盤だけを戻す', () => {
    store().resetGame()
    expect(store()).toMatchObject({ ...fresh, pieces: createInitialPieces('lineup'), gameMode: 'lineup', playMode: 'cpu', difficulty: 'expert' })
  })

  test('モードの切り替えは、そのモードの配置で始める', () => {
    store().setGameMode('wrestle')
    expect(store()).toMatchObject({ ...fresh, pieces: createInitialPieces('wrestle'), gameMode: 'wrestle', playMode: 'cpu', difficulty: 'expert' })
  })

  test('CPU 対戦は、選んだ難しさで、今のモードのまま始める', () => {
    useGameStore.setState({ playMode: 'local' })
    store().startCpuGame('easy')
    expect(store()).toMatchObject({ ...fresh, pieces: createInitialPieces('lineup'), gameMode: 'lineup', playMode: 'cpu', difficulty: 'easy' })
  })

  test('相手と難しさだけを変えても、盤は変わらない', () => {
    store().setPlayMode('local')
    store().setDifficulty('hard')
    expect(store()).toMatchObject({ winner: 'white', pieces: [], playMode: 'local', difficulty: 'hard' })
  })
})
