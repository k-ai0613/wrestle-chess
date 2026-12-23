import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { GameMode, GameState } from '../../src/types'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { nextStates } from '../support/boards'

// golden.txt は、版 81b5a02 の CPU どうしの対局12局を、その版のルールで記録したもの。1行が1手で、
// 「動かしたコマ 移動先 着手後の盤（上の段から61マス） 落ちた黒-落ちた白 次の人が指せる手の数」。
// ルールか初期配置を意図して変えたときだけ `npx vitest run golden -u` で作り直し、差分を見てからコミットする
const FILE = `${import.meta.dirname}/golden.txt`

const ROWS = [-4, -3, -2, -1, 0, 1, 2, 3, 4]
const ORDER = ROWS.flatMap(r => ROWS.filter(q => Math.abs(q + r) <= 4).map(q => `${q},${r}`))

const describeState = (state: GameState) => {
  const colors = new Map(state.pieces.map(p => [`${p.position.q},${p.position.r}`, p.color[0]]))
  const board = ORDER.map(cell => colors.get(cell) ?? '.').join('')
  return `${board} ${state.blackPiecesOut}-${state.whitePiecesOut} ${nextStates(state).length}`
}

test('前の版で作った棋譜を今の版で指し直すと、途中の盤も、指せる手の数も、勝敗も同じになる', async () => {
  const games = readFileSync(FILE, 'utf8').trimEnd().split(/\r?\n(?=#)/).map(game => game.split(/\r?\n/))
  const replayed = games.flatMap(([header, ...moves]) => {
    let state = createInitialGameState(header.split(' ')[1] as GameMode)
    const lines: string[] = []
    for (const move of moves) {
      const [id, to] = move.split(' ')
      const [q, r] = to.split(',').map(Number)
      const next = applyMove(state, id, { q, r })
      if (!next) break // ここから先は、今のルールでは指せない
      state = { ...state, ...next }
      lines.push(`${id} ${to} ${describeState(state)}`)
    }
    return [`# ${state.gameMode} ${state.winner}`, ...lines]
  })
  await expect(`${replayed.join('\n')}\n`).toMatchFileSnapshot(FILE)
})
