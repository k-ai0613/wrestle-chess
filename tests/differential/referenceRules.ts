import type { GameMode, PieceColor } from '../../src/types'

// ルールの参照実装。本番のルール（src/utils/）を使わず、別の考え方で書いてある:
// 本番はコマを1個ずつたどって動かす。こちらは盤の1列を配列として取り出し、1マス抜いて差し込む。
// ルールを変えるときは、本番のコードを写さずに、決まりの文章からここも書き直す。

export interface RefState {
  board: Record<string, string> // 「q,r」→ そこにいるコマのID
  turn: PieceColor
  out: Record<PieceColor, number>
  mode: GameMode
  quiet: number // 押し出しの無い手が続いた数
}

export interface RefResult extends RefState {
  winner: PieceColor | 'draw' | null
  reason: 'noMoves' | 'noProgress' | null
  touched: string[] // コマが動く前か後にいたマス
  pushed: number // 押した相手のコマの数
}

export const DIRECTIONS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]

const range = [-4, -3, -2, -1, 0, 1, 2, 3, 4]
const cells = range.flatMap(q => range.filter(r => Math.abs(q + r) <= 4).map(r => ({ q, r, key: `${q},${r}` })))

// 3つの向きの列の全部。同じ列のマスは、q・r・q+r のどれかが等しい
const AXES = [
  { along: [1, 0], same: (c: { q: number; r: number }) => c.r, order: (c: { q: number; r: number }) => c.q },
  { along: [0, 1], same: (c: { q: number; r: number }) => c.q, order: (c: { q: number; r: number }) => c.r },
  { along: [1, -1], same: (c: { q: number; r: number }) => c.q + c.r, order: (c: { q: number; r: number }) => c.q },
].map(({ along, same, order }) => ({
  along: along.join(),
  lines: range.map(n => cells.filter(c => same(c) === n).sort((a, b) => order(a) - order(b)).map(c => c.key)),
}))

// 5マスの並びの全部（75通り）
export const FIVES = AXES.flatMap(axis => axis.lines).flatMap(line => line.slice(4).map((_, i) => line.slice(i, i + 5)))

// key のマスを通る列を、direction の向きに並べて返す
function lineThrough(key: string, [dq, dr]: number[]): string[] {
  const forward = AXES.find(axis => axis.along === `${dq},${dr}`)
  const axis = forward ?? AXES.find(a => a.along === `${0 - dq},${0 - dr}`)!
  const line = axis.lines.find(l => l.includes(key))!
  return forward ? line : [...line].reverse()
}

const colorOf = (id: string | undefined) => id?.split('-')[0]

// key のマスのコマを direction へ動かす。動かせなければ null
function push(board: RefState['board'], key: string, direction: number[]) {
  const line = lineThrough(key, direction)
  const ids = line.map(k => board[k])
  const mover = colorOf(board[key])
  if (!mover) return null

  // 1列を文字にする: o は動かす人、x は相手、. は空き
  const text = ids.map(id => (!id ? '.' : colorOf(id) === mover ? 'o' : 'x')).join('')
  const start = text.slice(0, line.indexOf(key)).replace(/o+$/, '').length
  const match = /^(o+)(x*)(\.|$)/.exec(text.slice(start))
  if (!match) return null // 相手のすぐ後ろに、動かす人のコマがある
  const [, mine, theirs, gap] = match
  if (theirs === '' && gap === '') return null // 自分のコマが盤の外に出てしまう
  if (mine.length <= theirs.length) return null

  // 先の空きを1マス抜いて（空きが無ければ、いちばん外の相手が落ちて）、後ろに空きを差し込む
  const end = Math.min(start + mine.length + theirs.length, line.length - 1)
  const [fallen] = ids.splice(end, 1)
  ids.splice(start, 0, undefined as unknown as string)
  const after = { ...board }
  line.forEach((k, i) => {
    if (ids[i]) after[k] = ids[i]
    else delete after[k]
  })
  return { board: after, fallen: colorOf(fallen) as PieceColor | undefined, touched: line.slice(start, end + 1), pushed: theirs.length }
}

const hasFive = (board: RefState['board'], color: PieceColor) =>
  AXES.some(axis => axis.lines.some(line => line.map(k => (colorOf(board[k]) === color ? 'o' : '.')).join('').includes('ooooo')))

const canMove = (board: RefState['board'], color: PieceColor) =>
  Object.keys(board).some(key => colorOf(board[key]) === color && DIRECTIONS.some(d => push(board, key, d)))

export function referenceMove(state: RefState, key: string, direction: number[]): RefResult | null {
  const me = state.turn
  if (colorOf(state.board[key]) !== me) return null
  const pushed = push(state.board, key, direction)
  if (!pushed) return null

  const { board, fallen, touched } = pushed
  const rival: PieceColor = me === 'black' ? 'white' : 'black'
  const out = { ...state.out }
  if (fallen) out[fallen]++
  const quiet = fallen ? 0 : state.quiet + 1

  let winner: RefResult['winner'] = null
  let reason: RefResult['reason'] = null
  if (state.mode === 'wrestle' && out[rival] >= 6) winner = me
  if (state.mode === 'lineup') winner = hasFive(board, me) ? me : hasFive(board, rival) ? rival : null
  if (!winner && !canMove(board, rival)) [winner, reason] = ['draw', 'noMoves']
  if (!winner && quiet >= 150) [winner, reason] = ['draw', 'noProgress']
  return { board, turn: rival, out, mode: state.mode, quiet, winner, reason, touched, pushed: pushed.pushed }
}
