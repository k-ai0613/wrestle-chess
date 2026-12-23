import { expect, test } from 'vitest'
import type { GameState } from '../../src/types'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { nextStates } from '../support/boards'
import { GOLDEN_FILE, boardText, readGoldenGames } from '../support/golden'

// golden.txt は、版 81b5a02 の CPU どうしの対局12局を、その版のルールで記録したもの。1行が1手で、
// 「動かしたコマ 移動先 着手後の盤（上の段から61マス） 落ちた黒-落ちた白 次の人が指せる手の数」。
// ルールか初期配置を意図して変えたときだけ `npx vitest run golden -u` で作り直し、差分を見てからコミットする

const describeState = (state: GameState) =>
  `${boardText(state.pieces)} ${state.blackPiecesOut}-${state.whitePiecesOut} ${nextStates(state).length}`

test('前の版で作った棋譜を今の版で指し直すと、途中の盤も、指せる手の数も、勝敗も同じになる', async () => {
  const replayed = readGoldenGames().flatMap(({ mode, moves }) => {
    let state = createInitialGameState(mode)
    const lines: string[] = []
    for (const { id, to } of moves) {
      const next = applyMove(state, id, to)
      if (!next) break // ここから先は、今のルールでは指せない
      state = { ...state, ...next }
      lines.push(`${id} ${to.q},${to.r} ${describeState(state)}`)
    }
    return [`# ${state.gameMode} ${state.winner}`, ...lines]
  })
  await expect(`${replayed.join('\n')}\n`).toMatchFileSnapshot(GOLDEN_FILE)
})
