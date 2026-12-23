import { readFileSync } from 'node:fs'
import type { GameMode, HexCoord, Piece } from '../../src/types'
import { coordToKey } from '../../src/utils/hexUtils'

export const GOLDEN_FILE = `${import.meta.dirname}/../differential/golden.txt`

const ROWS = [-4, -3, -2, -1, 0, 1, 2, 3, 4]
const ORDER = ROWS.flatMap(r => ROWS.filter(q => Math.abs(q + r) <= 4).map(q => coordToKey({ q, r })))

// 盤を、上の段から61文字で書く。b は黒、w は白、. は空き
export function boardText(pieces: Pick<Piece, 'position' | 'color'>[]): string {
  const colors = new Map(pieces.map(p => [coordToKey(p.position), p.color[0]]))
  return ORDER.map(cell => colors.get(cell) ?? '.').join('')
}

export interface GoldenGame {
  mode: GameMode
  winner: string
  moves: { id: string; to: HexCoord; board: string }[]
}

export const readGoldenGames = (): GoldenGame[] =>
  readFileSync(GOLDEN_FILE, 'utf8').trimEnd().split(/\r?\n(?=#)/).map(game => {
    const [header, ...lines] = game.split(/\r?\n/)
    const [, mode, winner] = header.split(' ')
    return {
      mode: mode as GameMode,
      winner,
      moves: lines.map(line => {
        const [id, to, board] = line.split(' ')
        const [q, r] = to.split(',').map(Number)
        return { id, to: { q, r }, board }
      }),
    }
  })

// 黒が勝つ、いちばん短い棋譜
export const shortestWin = (mode: GameMode): GoldenGame =>
  readGoldenGames().filter(g => g.mode === mode && g.winner === 'black').sort((a, b) => a.moves.length - b.moves.length)[0]
