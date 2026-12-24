import { expect, test } from 'vitest'
import type { GameState } from '../../src/types'
import { getBestMove } from '../../src/utils/aiUtils'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { addCoords } from '../../src/utils/hexUtils'
import { nextStates } from '../support/boards'
import { GOLDEN_FILE, boardText, readGoldenGames } from '../support/golden'

// golden.txt は、版 81b5a02 の CPU どうしの対局12局を、その版のルールで記録したもの。1行が1手で、
// 「動かしたコマ 移動先 着手後の盤（上の段から61マス） 落ちた黒-落ちた白 次の人が指せる手の数」。
// ルールか初期配置を意図して変えたときだけ `node scripts/test.mjs golden -u` で作り直し、差分を見てからコミットする。
// 記録した手を指せなくなった対局は、そこから先を、今の CPU どうしで決着まで指し継ぐ

function cpuMove({ pieces, currentTurn, gameMode, movesSincePushOut }: GameState) {
  const { pieceId, direction } = getBestMove(pieces, currentTurn, 'normal', gameMode, movesSincePushOut)!
  return { id: pieceId, to: addCoords(pieces.find(p => p.id === pieceId)!.position, direction) }
}

const describeState = (state: GameState) =>
  `${boardText(state.pieces)} ${state.blackPiecesOut}-${state.whitePiecesOut} ${nextStates(state).length}`

test('前の版で作った棋譜を今の版で指し直すと、途中の盤も、指せる手の数も、勝敗も同じになる', async () => {
  const replayed = readGoldenGames().flatMap(({ mode, moves }) => {
    let state = createInitialGameState(mode)
    const lines: string[] = []
    let isOnRecord = true
    while (!state.winner) {
      const recorded = moves[lines.length]
      isOnRecord &&= recorded !== undefined && applyMove(state, recorded.id, recorded.to) !== null
      const { id, to } = isOnRecord ? recorded : cpuMove(state)
      const next = applyMove(state, id, to)
      if (!next) throw new Error(`CPU が選んだ手を、今のルールでは指せない: ${id} ${to.q},${to.r}`)
      state = { ...state, ...next }
      lines.push(`${id} ${to.q},${to.r} ${describeState(state)}`)
    }
    return [`# ${state.gameMode} ${state.winner}`, ...lines]
  })
  await expect(`${replayed.join('\n')}\n`).toMatchFileSnapshot(GOLDEN_FILE)
})
