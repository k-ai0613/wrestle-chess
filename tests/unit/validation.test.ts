import { describe, expect, test } from 'vitest'
import { createInitialGameState } from '../../src/utils/gameRules'
import {
  escapeHtml, isValidDifficulty, isValidGameMode, isValidGameState, isValidHexCoord, isValidPiece,
  isValidPieceColor, isValidPlayMode, isValidRoomId, isValidRoomResponse, sanitizeRoomId,
} from '../../src/utils/validation'

const state = createInitialGameState()
const piece = state.pieces[0]

test.each([
  ['ABC234', true], ['A', true], ['000000', true],
  ['', false], ['ABC2345', false], ['abc234', false], ['ABC 23', false], ['ABC-23', false], ['ＡＢＣ', false], ['ABC23\n', false],
  [undefined, false], [123456, false], [['ABC234'], false],
])('部屋のIDとして %o を受け付けるか: %s', (id, valid) => {
  expect(isValidRoomId(id as string)).toBe(valid)
})

test.each([
  ['abc234', 'ABC234'], [' ab-c 2_3!4 ', 'ABC234'], ['ABCDEFGH', 'ABCDEF'], ['あいう', ''], ['<b>', 'B'], [undefined, ''], [42, ''],
])('入力 %o は %o に整える', (input, id) => {
  expect(sanitizeRoomId(input as string)).toBe(id)
})

test('決まった値だけを受け付ける', () => {
  const cases: [(value: unknown) => boolean, string[]][] = [
    [isValidPieceColor, ['black', 'white']],
    [isValidGameMode, ['wrestle', 'lineup']],
    [isValidPlayMode, ['local', 'cpu']],
    [isValidDifficulty, ['easy', 'normal', 'hard', 'expert']],
  ]
  for (const [isValid, values] of cases) {
    expect(values.every(isValid)).toBe(true)
    expect([undefined, null, '', 'draw', 'online', 0, {}, values].some(isValid)).toBe(false)
  }
})

test.each([
  [{ q: 0, r: 0 }, true], [{ q: 4, r: -4 }, true], [{ q: -4, r: 0 }, true],
  [{ q: 5, r: 0 }, false], [{ q: 4, r: 1 }, false], [{ q: 0.5, r: 0 }, false], [{ q: NaN, r: 0 }, false],
  [{ q: '0', r: 0 }, false], [{ q: 0, r: '0' }, false], [{ q: 0 }, false], [null, false], ['0,0', false],
])('盤の座標として %o を受け付けるか: %s', (coord, valid) => {
  expect(isValidHexCoord(coord)).toBe(valid)
})

test.each([
  ['正しいコマ', {}, true],
  ['ID が文字でない', { id: 1 }, false],
  ['ID が空', { id: '' }, false],
  ['ID が20文字', { id: `black-${'1'.repeat(14)}` }, true],
  ['ID が21文字', { id: `black-${'1'.repeat(15)}` }, false],
  ['ID の前に余分な文字', { id: 'xblack-0' }, false],
  ['ID の後に余分な文字', { id: 'black-0x' }, false],
  ['ID に番号が無い', { id: 'black-' }, false],
  ['色が違う', { color: 'red' }, false],
  ['盤の外', { position: { q: 5, r: 0 } }, false],
  ['場所が無い', { position: undefined }, false],
])('コマの検証: %s', (_, change, valid) => {
  expect(isValidPiece({ ...piece, ...change })).toBe(valid)
})

test('コマでないものは受け付けない', () => {
  expect(isValidPiece(null)).toBe(false)
  expect(isValidPiece('black-0')).toBe(false)
})

describe('盤面の検証', () => {
  test.each([
    ['最初の盤面', {}],
    ['黒の勝ち', { winner: 'black' }],
    ['投了', { winner: 'white', endReason: 'resign' }],
    ['退室', { winner: 'white', endReason: 'left' }],
    ['時間切れ', { winner: 'white', endReason: 'timeout' }],
    ['押し出しの無い引き分け', { winner: 'draw', endReason: 'noProgress', movesSincePushOut: 150 }],
    ['動けない引き分け', { winner: 'draw', endReason: 'noMoves' }],
    ['全部押し出された', { pieces: [], blackPiecesOut: 14, whitePiecesOut: 14 }],
    ['選択中', { selectedPieceIds: ['black-0'] }],
    ['直前の手', { lastMoved: [{ q: 0, r: 0 }] }],
    ['直前の手が28マス', { lastMoved: Array(28).fill({ q: 0, r: 0 }) }],
  ])('受け付ける: %s', (_, change) => {
    expect(isValidGameState({ ...state, ...change })).toBe(true)
  })

  test.each([
    ['コマの一覧が無い', { pieces: undefined }],
    ['コマが多すぎる', { pieces: [...state.pieces, { ...piece, id: 'black-14', position: { q: 0, r: 0 } }] }],
    ['壊れたコマ', { pieces: [{ ...piece, color: 'red' }] }],
    ['同じマスに2個', { pieces: [piece, { ...piece, id: 'black-1' }] }],
    ['手番が無い', { currentTurn: null }],
    ['手番が draw', { currentTurn: 'draw' }],
    ['落ちた黒が負', { blackPiecesOut: -1 }],
    ['落ちた黒が多すぎる', { blackPiecesOut: 15 }],
    ['落ちた黒が文字', { blackPiecesOut: '1' }],
    ['落ちた黒が小数', { blackPiecesOut: 1.5 }],
    ['落ちた黒が NaN', { blackPiecesOut: NaN }],
    ['落ちた白が負', { whitePiecesOut: -1 }],
    ['落ちた白が多すぎる', { whitePiecesOut: 15 }],
    ['落ちた白が文字', { whitePiecesOut: '1' }],
    ['落ちた白が小数', { whitePiecesOut: 1.5 }],
    ['落ちた白が NaN', { whitePiecesOut: NaN }],
    ['知らないモード', { gameMode: 'other' }],
    ['知らない遊び方', { playMode: 'online' }],
    ['知らない難しさ', { difficulty: 'max' }],
    ['知らない勝者', { winner: 'red' }],
    ['勝者が無い', { winner: undefined }],
    ['知らない理由', { endReason: 'other' }],
    ['理由が無い', { endReason: undefined }],
    ['手数が負', { movesSincePushOut: -1 }],
    ['手数が小数', { movesSincePushOut: 1.5 }],
    ['手数が無い', { movesSincePushOut: undefined }],
    ['直前の手が無い', { lastMoved: undefined }],
    ['直前の手が盤の外', { lastMoved: [{ q: 9, r: 0 }] }],
    ['直前の手が29マス', { lastMoved: Array(29).fill({ q: 0, r: 0 }) }],
    ['選択が無い', { selectedPieceIds: undefined }],
    ['選択が文字でない', { selectedPieceIds: [1] }],
  ])('断る: %s', (_, change) => {
    expect(isValidGameState({ ...state, ...change })).toBe(false)
  })

  test('盤面でないものは断る', () => {
    expect(isValidGameState(null)).toBe(false)
    expect(isValidGameState('state')).toBe(false)
  })
})

describe('入室の返事の検証', () => {
  const seat = { connected: true, left: false }
  const entered = {
    success: true, roomId: 'ABC234', color: 'black', token: 'secret', gameState: null, turnLeftMs: null,
    seats: { black: seat, white: seat }, rematch: [],
  }

  test.each([
    ['待機中', {}],
    ['対局中', { gameState: state, turnLeftMs: 1000 }],
    ['観戦', { color: 'spectator', token: null }],
    ['再戦の申し込みあり', { rematch: ['white'] }],
  ])('受け付ける: %s', (_, change) => {
    expect(isValidRoomResponse({ ...entered, ...change })).toBe(true)
  })

  test.each([
    ['ID が無い', { roomId: undefined }],
    ['知らない席', { color: 'red' }],
    ['合言葉が文字でない', { token: 1 }],
    ['合言葉が無い', { token: undefined }],
    ['壊れた盤面', { gameState: { ...state, pieces: 'none' } }],
    ['盤面が無い', { gameState: undefined }],
    ['残り時間が文字', { turnLeftMs: '1000' }],
    ['残り時間が無限', { turnLeftMs: Infinity }],
    ['席の様子が無い', { seats: null }],
    ['白の席の様子が無い', { seats: { black: seat } }],
    ['黒の席の様子が null', { seats: { black: null, white: seat } }],
    ['黒の席の様子が壊れている', { seats: { black: { connected: 1, left: false }, white: seat } }],
    ['白の席の様子が壊れている', { seats: { black: seat, white: { connected: true } } }],
    ['再戦の一覧が無い', { rematch: undefined }],
    ['再戦に知らない色', { rematch: ['red'] }],
    ['成功かどうかが分からない', { success: 'yes' }],
  ])('断る: %s', (_, change) => {
    expect(isValidRoomResponse({ ...entered, ...change })).toBe(false)
  })

  test('失敗の返事は、知っている理由だけを受け付ける', () => {
    for (const error of ['ROOM_NOT_FOUND', 'ROOM_FULL', 'SEAT_TAKEN', 'TOO_MANY_ROOMS', 'INVALID_REQUEST', 'SERVER_BUSY']) {
      expect(isValidRoomResponse({ success: false, error })).toBe(true)
    }
    expect(isValidRoomResponse({ success: false, error: 'OTHER' })).toBe(false)
    expect(isValidRoomResponse({ success: false })).toBe(false)
    expect(isValidRoomResponse({ success: 'no', error: 'ROOM_FULL' })).toBe(false)
    expect(isValidRoomResponse(undefined)).toBe(false)
    expect(isValidRoomResponse('ok')).toBe(false)
  })
})

test('HTML の特別な文字を置き換える', () => {
  expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#039;y&#039;&gt;&amp;&lt;/a&gt;')
  expect(escapeHtml(null as unknown as string)).toBe('')
})
