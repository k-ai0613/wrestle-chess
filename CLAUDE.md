# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

人の確認: 置かない（2026-12-22 利用者の指示。コード・設計・計画の中身の確認は AI のレビューと裁定で閉じる）

## Commands

```bash
npm run dev      # Start development server
npm run build    # TypeScript compile + Vite build
npm run lint     # ESLint
npm run preview  # Preview production build
npm run build:native  # Mobile web build -> dist-native/ (AdSense removed)
npm run cap:sync      # build:native + cap sync (copy web assets into android/ ios/)
npm run cap:android   # cap:sync + open Android Studio (cap:ios: macOS only)

npm ci --prefix server         # `server/` has its own dependencies (the tests need them too)
npm start --prefix server      # online server on http://localhost:3001

npm run test:all      # Every check below, plus lint, types and build. About 5 min, stops itself after 9
npm test              # Vitest: unit, integration, property and differential tests. Stops itself after 5 min
npm test --prefix server       # Node's built-in runner: rules, CPU and the online server
npm run test:e2e      # Playwright (once per machine: npx playwright install)
```

## テストの決まり（2026-12-23 利用者の指示）

機能の追加・変更と不具合の修正には、必ずテストを付ける。コミットの前に `npm run test:all` を通す。

| 変更 | 必ず足すテスト |
|---|---|
| ルール・勝敗 | 単体＋プロパティ＋差分（`referenceRules.ts` も、本番のコードを写さずに直す） |
| CPU | 単体＋差分 |
| 画面・操作 | 部品の単体。主要な動線（対局の開始から決着まで・招待・復帰）なら E2E も |
| 通信・部屋・席 | サーバーの結合（`server/tests/`）＋プロパティ（部屋の操作の順）＋画面と本物のサーバーの結合（`tests/integration/`）＋E2E |
| 保存・入力の検証 | 単体＋プロパティ |
| 不具合の修正 | 直す前に落ちる再現テスト（先に書く）。種類は、上の行のうち、その不具合が見えるものだけでよい |
| 文言・見た目だけ | 足さない。今あるテストを通す |
| 依存・ビルドの設定・CI・`scripts/` | 足さない。今あるテストを通す（`vite.config.ts` は単体） |

- 2つの行に当たる変更には、両方の行のテストを足す（不具合の修正は除く）。
- 置き場所、書くときの注意、何をどのテストが確かめているかの表は `tests/README.md`。テストを足したら、その表も直す。
- カバレッジの下限（`vitest.config.ts`）を下げるときと、今あるテストの期待値を変えるときは、理由をコミットメッセージに書く。

## Architecture

Wrestle Chess is an Abalone-inspired hexagonal board strategy game. React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand.

### App Routing

App.tsx uses a state-based router (`appPlayMode`) instead of a router library. All screens are conditionally rendered based on this state: `menu | local | cpu | cpu-select | online-lobby | online-game | privacy | contact | about | howtoplay`.

### Hexagonal Coordinate System

Axial coordinates `{ q, r }` with board radius 4 (61 cells). The 6 directions are defined in `src/types/index.ts` as `HEX_DIRECTIONS`. Flat-top hexagons rendered via SVG.

### State Management

Zustand stores (no providers needed):
- `gameStore.ts` — Game state (pieces, turns, winner, mode).
- `onlineStore.ts` — Online session (roomId, seat token, color, both seats' status, rematch offers, turn deadline).

### Game Logic (src/utils/) — shared by the client and `server/`

- `gameRules.ts` — Initial layouts, `applyMove` (the only place that changes the board and decides the winner or a draw). `winner` is `'black' | 'white' | 'draw' | null`; `endReason` says why when it was not a normal win.
- `pushUtils.ts` — Push mechanics (own consecutive pieces > opponent's). The UI uses `getSelectableMoves`, which leaves out cells with your own pieces: tapping one means reselecting.
- `lineupUtils.ts` — 5-in-a-row detection.
- `aiUtils.ts` — CPU: alpha-beta with iterative deepening and a time limit (depth: normal=2, hard=3, expert=4).

### Game Modes & Win Conditions

- `wrestle` — Push 6 opponent pieces off the board to win.
- `lineup` — Align 5 pieces to win. A push that lines up 5 only for the opponent makes the opponent win; if both get 5, the mover wins. Uses its own initial layout: the wrestle layout already contains 5 in a row.
- Draw (both modes) — 150 moves in total without a push-out (`NO_PUSH_OUT_LIMIT`), or the next player has no legal move (the reason shown when both apply).

### Play Modes

- Local (2 players, same device)
- CPU (black=human, white=CPU; 4 difficulty levels)
- Online (Socket.IO rooms)

### i18n

`src/utils/i18n.ts` — `getTranslations(language)` returns a typed `Translations` object. Language auto-detected from browser, toggled via button. All UI components receive `language` as a prop from App.tsx.

### Online Multiplayer

- `server/` is authoritative: clients send only `(pieceId, to)`; the server applies `gameRules.ts` and broadcasts the board. Event types: `src/utils/onlineProtocol.ts`.
- `server/src/rooms.ts` holds the room rules (no I/O) and returns a `Change`; `server/src/app.ts` publishes it and runs one timer per room.
- A match starts when both seats are filled and connected. Each move has 3 minutes (10 for the first move of the first game, not of rematches); running out, resigning or leaving loses. A disconnected player keeps the seat while the match runs, and for 10 minutes while waiting or after the end. Seats are never given to others once a match has started; before that, the guest seat goes to the next visitor while its owner is disconnected.
- A rematch needs both players and swaps who goes first.
- The client makes the guest's seat token and saves it before joining, so a lost reply does not lose the seat. If the reply does not come or cannot be read, the client reconnects: otherwise its next action would count as leaving that seat. Leaving a running match after the confirmation deletes the token at once. Any other leave (lobby, finished match, or another tab has written the record since) deletes it only after the server confirms that the seat was given up, because the connection may be dead without the client knowing, or that tab may hold the seat (the server answers a leave from a connection that is in no room with `success: false`, and handles a leave that arrives while it is asking `areYouThere` once that is decided, even if that connection has closed by then, but never against a tab that took the seat after the question): the menu hides the seat for up to 2 seconds while waiting for the reply, and a reply within 20 seconds still deletes it. If a match or a rematch starts while the server is asking, a leave that arrived before the start closes the room without a winner, and one that arrived after it loses the match. Spectators reconnect with `WATCH_ONLY` and never take a seat; before the match starts, a waiting spectator can take the guest seat with a button while its owner is disconnected.
- When a room limit (per client or total) is reached, the oldest finished room with nobody connected is closed to make space. Waiting rooms and running matches are never closed for this; if there is no finished room, creating fails.
- A room counts for the address its owner had when taking the seat, even after they return from another network. A room that passes to the guest when the host leaves is kept even if it puts the guest over the limit.
- Seat tokens are kept in `localStorage`, up to 3 joined rooms plus up to 3 whose join was not answered (`src/utils/seatStorage.ts`; the menu lists them all), so a reload returns to the same seat. Two tabs of one browser are therefore the same player: use another browser profile to test two players. The tab that returned to the seat last keeps it. A tab that reconnects by itself checks whether another tab has written the record of its seat (same token) since; if so, it sends `returnToSeat` instead of `joinRoom`: the server does not take the seat from another tab (it answers `SEAT_TAKEN`, and the client goes to the lobby), only from an earlier connection of the same tab (`auth.tab`) or from a tab that does not answer `areYouThere` within 3 seconds, because the server may take up to 20 seconds to notice a lost connection. If the asked connection ends first (noticed as lost, or cut because another tab took the seat), the server decides at once. If nobody is there (that tab was closed or is cut off too), it returns to the seat. A tab stops using a connection before it opens the next one, and an operation held up on the old connection may arrive after the tab has returned: neither `joinRoom` nor `returnToSeat` takes the seat from a later connection of the same tab (`SEAT_TAKEN`; the client keeps the token), and the leave sent behind it finds no seat to give up. A tab that returns by itself leaves the record as that tab wrote it, so that tab can still take the seat back when it reconnects. A tab that enters a room reads the saved token again once connected: another tab may have taken the seat in the meantime, and overwriting its token would leave that seat unreachable.
- Only an explicit leave (`leaveOnlineRoom`) gives up the seat. Effect cleanup in `src/hooks/useOnlineGame.ts` just disconnects.
- Links: `?room=ID` opens the lobby with the ID filled in, `?page=privacy|about|contact|howtoplay` opens an info page (`src/utils/entryLink.ts`).
- Client env: `VITE_SERVER_URL`. If unset in a production build, the online button is hidden.
- Server env: `PORT`, `ALLOWED_ORIGINS` (comma separated; the server refuses to start in production without it), `CLIENT_IP_HEADER` (header with the client address behind a proxy; used for the per-client limits on rooms, connections, and create/join requests). `render.yaml` deploys it on Render. Rooms live in memory, so run a single instance.

### Mobile App (Capacitor)

iOS/Android app wrapping the web build (Capacitor 8). Build/release steps are in `MOBILE.md`. `android/` and `ios/` (generated by `cap add`) are meant to be version-controlled; appId `com.futaai2021.wrestlechess` (immutable after store release).

- `--mode native` (`npm run build:native`) outputs to `dist-native/`. The `nativeIndexHtml` plugin in `vite.config.ts` strips the AdSense loader (AdSense is not allowed inside apps) and adds `viewport-fit=cover`; it throws if `index.html` no longer matches. **Do not change the web `index.html` AdSense tag for this.**
- `AdBanner` renders nothing when `Capacitor.isNativePlatform()`.
- Android hardware back button is handled in `App.tsx` (open dialog -> close it, non-menu -> menu with a confirmation during a game, menu -> exit).
- `main.tsx` has a native-only branch: `SystemBars.setStyle(Dark)` (light status-bar text; the UI is always dark).
- Safe-area insets: `#root` padding + `.h-screen` / `.min-h-screen` overrides in `index.css` (no effect on web, where insets are 0).
- ESLint ignores `android/`, `ios/`, `dist-native/`.
