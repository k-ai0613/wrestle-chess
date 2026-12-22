import { AdBanner } from './AdBanner';
import { isOnlineAvailable } from '../services/socket';
import { NO_PUSH_OUT_LIMIT } from '../utils/gameRules';

interface HowToPlayProps {
  onBack: () => void;
  language: 'ja' | 'en';
}

export function HowToPlay({ onBack, language }: HowToPlayProps) {
  const isJa = language === 'ja';

  return (
    <div className="min-h-screen bg-gray-900 text-white p-4 overflow-auto">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold mb-6">
          {isJa ? '遊び方' : 'How to Play'}
        </h1>

        <AdBanner slot="7533049587" />

        <div className="space-y-6 text-gray-300 text-sm leading-relaxed">
          {isJa ? (
            <>
              <section>
                <h2 className="text-lg font-bold text-white mb-2">基本ルール</h2>
                <p>
                  黒と白のプレイヤーが交互に駒を動かします。
                  自分のターンでは、自分の色の駒を選択して移動させます。
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">駒の動かし方</h2>
                <ol className="list-decimal list-inside space-y-2">
                  <li>移動させたい駒をタップして選択</li>
                  <li>同じ直線上で隣り合う自分の駒は、まとめて動きます（列の一部だけを動かすことはできません）</li>
                  <li>ハイライトされたマスが移動可能な場所</li>
                  <li>移動先をタップして駒を動かす（別の自分の駒をタップすると選び直しになります）</li>
                </ol>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">押し出しのルール</h2>
                <ul className="list-disc list-inside space-y-2">
                  <li>相手の駒を押すことができます</li>
                  <li>押すには、自分の駒の数が相手より多い必要があります</li>
                  <li>例：自分3個 vs 相手2個 = 押せる</li>
                  <li>押される相手の駒のすぐ後ろに別の駒があると、押せません</li>
                  <li>盤の端に追い詰めて押し出すと、相手の駒を排除できます</li>
                </ul>
              </section>

              <section className="bg-gray-800 p-4 rounded-lg">
                <h2 className="text-lg font-bold text-white mb-2">勝利条件</h2>
                <div className="space-y-3">
                  <div>
                    <h3 className="font-bold text-blue-400">押し出しモード</h3>
                    <p>相手の駒を6個以上盤外に押し出せば勝利！</p>
                  </div>
                  <div>
                    <h3 className="font-bold text-blue-400">整列モード</h3>
                    <p>自分の駒を一直線に5個並べれば勝利！</p>
                  </div>
                  <div>
                    <h3 className="font-bold text-blue-400">引き分け</h3>
                    <p>
                      両者あわせて{NO_PUSH_OUT_LIMIT}手のあいだ押し出しが無いか、
                      次の人に動かせる駒が無いと引き分けです。
                    </p>
                  </div>
                </div>
              </section>

              {isOnlineAvailable && (
                <section>
                  <h2 className="text-lg font-bold text-white mb-2">オンライン対戦</h2>
                  <ul className="list-disc list-inside space-y-2">
                    <li>1手の制限時間は3分です。1局目の最初の1手だけは10分あります</li>
                    <li>時間が切れるか、投了するか、「メニュー」で対局を抜けると負けになります</li>
                    <li>通信が切れても、時間内に戻れば続きから指せます。画面を閉じたときは、メニューの「対戦に戻る」から戻れます</li>
                    <li>再戦は2人とも「もう一度」を押すと始まり、先手が入れ替わります</li>
                  </ul>
                </section>
              )}

              <section>
                <h2 className="text-lg font-bold text-white mb-2">ヒント</h2>
                <ul className="list-disc list-inside space-y-2">
                  <li>複数の駒をまとめて動かすと、押す力が強くなります</li>
                  <li>盤の中央を制圧すると有利です</li>
                  <li>相手を端に追い詰める動きを狙いましょう</li>
                  <li>自分の駒が孤立しないように注意</li>
                </ul>
              </section>
            </>
          ) : (
            <>
              <section>
                <h2 className="text-lg font-bold text-white mb-2">Basic Rules</h2>
                <p>
                  Black and white players take turns moving pieces.
                  On your turn, select and move pieces of your color.
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">How to Move</h2>
                <ol className="list-decimal list-inside space-y-2">
                  <li>Tap a piece to select it</li>
                  <li>Your adjacent pieces in the same line move together (you cannot move only part of a line)</li>
                  <li>Highlighted cells show valid move destinations</li>
                  <li>Tap a destination to move your pieces (tapping another of your pieces selects it instead)</li>
                </ol>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">Pushing Rules</h2>
                <ul className="list-disc list-inside space-y-2">
                  <li>You can push opponent's pieces</li>
                  <li>To push, you need more pieces than the opponent</li>
                  <li>Example: Your 3 pieces vs Opponent's 2 = Can push</li>
                  <li>You cannot push if another piece is right behind the pushed pieces</li>
                  <li>Push pieces off the edge to eliminate them</li>
                </ul>
              </section>

              <section className="bg-gray-800 p-4 rounded-lg">
                <h2 className="text-lg font-bold text-white mb-2">Victory Conditions</h2>
                <div className="space-y-3">
                  <div>
                    <h3 className="font-bold text-blue-400">Push Out Mode</h3>
                    <p>Push 6 or more of your opponent's pieces off the board to win!</p>
                  </div>
                  <div>
                    <h3 className="font-bold text-blue-400">Line Up Mode</h3>
                    <p>Align 5 of your pieces in a straight line to win!</p>
                  </div>
                  <div>
                    <h3 className="font-bold text-blue-400">Draw</h3>
                    <p>
                      The game is a draw after {NO_PUSH_OUT_LIMIT} moves in total without a push-out,
                      or when the next player has no piece to move.
                    </p>
                  </div>
                </div>
              </section>

              {isOnlineAvailable && (
                <section>
                  <h2 className="text-lg font-bold text-white mb-2">Online Play</h2>
                  <ul className="list-disc list-inside space-y-2">
                    <li>You have 3 minutes per move, and 10 minutes for the very first move (not in rematches)</li>
                    <li>You lose if you run out of time, resign, or leave the match with "Menu"</li>
                    <li>If you are disconnected, you can continue when you return in time. If you closed the page, use "Return to match" in the menu</li>
                    <li>A rematch starts when both players press "Play again", and the other player goes first</li>
                  </ul>
                </section>
              )}

              <section>
                <h2 className="text-lg font-bold text-white mb-2">Tips</h2>
                <ul className="list-disc list-inside space-y-2">
                  <li>Moving multiple pieces together increases pushing power</li>
                  <li>Controlling the center gives you an advantage</li>
                  <li>Try to corner your opponent at the edges</li>
                  <li>Avoid letting your pieces become isolated</li>
                </ul>
              </section>
            </>
          )}
        </div>

        <button
          onClick={onBack}
          className="mt-8 px-6 py-2 bg-gray-700 text-white rounded hover:bg-gray-600"
        >
          {isJa ? '戻る' : 'Back'}
        </button>
      </div>
    </div>
  );
}
