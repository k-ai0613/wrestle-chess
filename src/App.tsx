import { useState, useEffect, useEffectEvent, useCallback, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { HexBoard } from './components/HexBoard';
import { OnlineLobby } from './components/OnlineLobby';
import { ConfirmDialog } from './components/ConfirmDialog';
import { TurnTimer } from './components/TurnTimer';
import { PrivacyPolicy } from './components/PrivacyPolicy';
import { Contact } from './components/Contact';
import { About } from './components/About';
import { HowToPlay } from './components/HowToPlay';
import { useGameStore } from './store/gameStore';
import { useOnlineStore } from './store/onlineStore';
import type { HexCoord, Difficulty, GameMode } from './types';
import { coordEquals } from './utils/hexUtils';
import { NO_PUSH_OUT_LIMIT } from './utils/gameRules';
import { clearEntryLink, readEntryLink, type InfoPage } from './utils/entryLink';
import { isOnlineAvailable, offerRematch, resign } from './services/socket';
import { leaveOnlineRoom, resumableSeats, submitAction, submitMove, useOnlineGame, type RoomLostReason } from './hooks/useOnlineGame';
import { getTranslations, detectLanguage, type Language } from './utils/i18n';

type AppPlayMode = 'menu' | 'local' | 'cpu' | 'cpu-select' | 'online-lobby' | 'online-game' | InfoPage;

// 残りがこの手数になったら、引き分けまでの手数を知らせる
const DRAW_WARNING = 20;

interface Confirmation {
  message: string;
  label: string;
  action: () => void;
}

function App() {
  const [entry] = useState(readEntryLink);
  const [appPlayMode, setAppPlayMode] = useState<AppPlayMode>(
    entry.page ?? (entry.roomId && isOnlineAvailable ? 'online-lobby' : 'menu')
  );
  // ロビーを開いたときに入る部屋。招待リンクはIDを入れておくだけ、「対戦に戻る」はそのまま戻る
  const [lobbyRoom, setLobbyRoom] = useState<{ id: string; resume: boolean } | null>(
    entry.roomId ? { id: entry.roomId, resume: false } : null
  );
  const [roomLostReason, setRoomLostReason] = useState<RoomLostReason | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [language, setLanguage] = useState<Language>(detectLanguage());
  const t = getTranslations(language);
  useEffect(() => {
    document.documentElement.lang = language; // 読み上げソフトは、これを見て読み方を選ぶ
  }, [language]);
  // 前の画面を下へ送っていても、次の画面は先頭から見せる
  const shownMode = useRef(appPlayMode);
  useEffect(() => {
    if (shownMode.current !== appPlayMode) window.scrollTo(0, 0);
    shownMode.current = appPlayMode;
  }, [appPlayMode]);
  // メニューと難易度の画面には、前の画面で押したのと同じ場所にボタンが出ることがある。続けて押した2回目は、それに当てない
  // （0.5秒は、Windows のダブルクリックの間隔）。クリックの回数（detail）は、指では2回目も1のブラウザがあるので、
  // 時刻と場所で見分ける。detail が0なのは、キーボードなど、場所の無いクリック
  const lastPress = useRef({ at: 0, x: 0, y: 0, mode: appPlayMode });
  const skipRepeat = useEffectEvent((e: MouseEvent) => {
    const { at, x, y, mode } = lastPress.current;
    const isRepeat = e.detail > 0 && mode !== appPlayMode && (appPlayMode === 'menu' || appPlayMode === 'cpu-select')
      && e.timeStamp - at < 500 && Math.hypot(e.clientX - x, e.clientY - y) < 30;
    lastPress.current = { at: e.timeStamp, x: e.clientX, y: e.clientY, mode: isRepeat ? mode : appPlayMode };
    if (isRepeat) e.stopPropagation();
  });
  useEffect(() => {
    const onClick = (e: MouseEvent) => skipRepeat(e);
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, []);

  const {
    pieces,
    selectedPieceIds,
    currentTurn,
    gameMode,
    difficulty,
    winner,
    endReason,
    movesSincePushOut,
    lastMoved,
    selectPiece,
    clearSelection,
    getPieceAt,
    getValidMoves,
    movePieces,
    resetGame,
    setGameMode,
    setPlayMode,
    startCpuGame,
    makeCpuMove,
  } = useGameStore();

  const { roomId, playerColor, connected, seats, rematch, turnEndsAt, sending, failed } = useOnlineStore();

  const isOnline = appPlayMode === 'online-game';
  const isCpu = appPlayMode === 'cpu';
  const isMyTurn = !isOnline || playerColor === currentTurn;

  const isPlayer = isOnline && playerColor !== null && playerColor !== 'spectator';
  const opponent = playerColor === 'black' ? 'white' : 'black';

  const handleOnlineGameStart = useCallback(() => {
    setLobbyRoom(null);
    setAppPlayMode('online-game');
  }, []);
  const handleOnlineRoomLost = useCallback((reason: RoomLostReason) => {
    setLobbyRoom(null);
    setRoomLostReason(reason);
    setAppPlayMode('online-lobby');
  }, []);
  useOnlineGame(
    appPlayMode === 'online-lobby' || isOnline,
    handleOnlineGameStart,
    handleOnlineRoomLost
  );

  // 移動可能先を取得
  const validMoves = getValidMoves();

  // CPUの手番を実行
  useEffect(() => {
    if (isCpu && currentTurn === 'white' && !winner) {
      const timer = setTimeout(() => {
        makeCpuMove();
      }, 500); // 少し遅延させて自然に見せる
      return () => clearTimeout(timer);
    }
  }, [isCpu, currentTurn, winner, makeCpuMove]);

  const handleCellClick = (coord: HexCoord) => {
    if (winner || !isMyTurn) return;
    if (isOnline && (!connected || sending)) return; // 届かない手は指させない
    if (isCpu && currentTurn === 'white') return; // CPUのターン中は操作不可

    if (validMoves.some(m => coordEquals(m, coord))) {
      if (isOnline) {
        const pieceId = selectedPieceIds[0];
        clearSelection();
        void submitMove(pieceId, coord);
      } else {
        movePieces(coord);
      }
      return;
    }

    const piece = getPieceAt(coord);
    if (piece?.color === currentTurn && !selectedPieceIds.includes(piece.id)) {
      selectPiece(piece.id);
    } else {
      clearSelection();
    }
  };

  // 進んでいる対局が消える操作は、先に確かめる
  const isInProgress = !winner && (isOnline ? isPlayer : (appPlayMode === 'local' || isCpu) && lastMoved.length > 0);
  // 確認を開いている間に対局が終わったら閉じる（次の対局に持ち越さない）
  if (confirmation && !isInProgress) setConfirmation(null);
  const confirmIfInProgress = (message: string, label: string, action: () => void) => {
    if (isInProgress) setConfirmation({ message, label, action });
    else action();
  };

  const goToMenu = () => {
    if (isOnline || appPlayMode === 'online-lobby') leaveOnlineRoom(isInProgress);
    clearEntryLink();
    setLobbyRoom(null);
    setAppPlayMode('menu');
    resetGame();
  };
  const handleBackToMenu = () => confirmIfInProgress(
    isOnline ? t.confirmLeaveMatch : t.confirmMenu,
    isOnline ? t.leaveMatch : t.menu,
    goToMenu
  );

  // Android のハードウェア戻るボタン。既定の動作（即アプリ終了）を、画面遷移に合わせて上書きする
  const handleBackButton = useEffectEvent(() => {
    if (confirmation) setConfirmation(null);
    else if (appPlayMode === 'menu') void CapacitorApp.exitApp();
    else handleBackToMenu();
  });
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = CapacitorApp.addListener('backButton', () => handleBackButton());
    return () => {
      listener.then((handle) => handle.remove());
    };
  }, []);

  const handleResetGame = () => confirmIfInProgress(t.confirmReset, t.reset, resetGame);
  const handleSetGameMode = (mode: GameMode) => {
    if (mode === gameMode) return;
    confirmIfInProgress(t.confirmMode, t.switchMode, () => setGameMode(mode));
  };

  const handleResign = () => setConfirmation({
    message: t.confirmResign,
    label: t.resign,
    action: () => void submitAction(resign),
  });
  const handleRematch = () => void submitAction(offerRematch);

  const handleStartLocalGame = () => {
    setPlayMode('local'); // 直前がCPU対戦だと、白のコマを選べないままになる
    resetGame();
    setAppPlayMode('local');
  };

  const handleOpenOnlineLobby = () => {
    setRoomLostReason(null);
    setAppPlayMode('online-lobby');
  };

  // 再読み込みやアプリの終了の前にいた対戦
  const savedSeats = appPlayMode === 'menu' && isOnlineAvailable ? resumableSeats() : [];
  const handleResume = (id: string) => {
    setLobbyRoom({ id, resume: true });
    handleOpenOnlineLobby();
  };

  const handleStartCpuGame = (diff: Difficulty) => {
    startCpuGame(diff);
    setAppPlayMode('cpu');
  };

  // メニュー画面
  if (appPlayMode === 'menu') {
    return (
      <div className="relative min-h-screen bg-gray-900 flex flex-col items-center justify-center p-4">
        {/* 言語切替 */}
        <div className="absolute top-4 right-4">
          <button
            onClick={() => setLanguage(language === 'ja' ? 'en' : 'ja')}
            className="px-3 py-1 bg-gray-700 text-white text-sm rounded hover:bg-gray-600"
          >
            {language === 'ja' ? 'EN' : 'JP'}
          </button>
        </div>

        <h1 className="text-3xl sm:text-4xl font-bold text-white mb-6 sm:mb-8">{t.title}</h1>

        <div className="flex flex-col gap-3 sm:gap-4 w-56 sm:w-64">
          {savedSeats.map(seat => (
            <button
              key={seat.roomId}
              onClick={() => handleResume(seat.roomId)}
              className="py-3 sm:py-4 bg-yellow-500 text-gray-900 font-bold rounded-lg text-lg sm:text-xl hover:bg-yellow-400"
            >
              {t.resume}
              {savedSeats.length > 1 && <span className="block text-sm font-mono">{seat.roomId}</span>}
            </button>
          ))}
          <button
            onClick={handleStartLocalGame}
            className="py-3 sm:py-4 bg-blue-600 text-white font-bold rounded-lg text-lg sm:text-xl hover:bg-blue-500"
          >
            {t.localPlay}
          </button>
          <button
            onClick={() => setAppPlayMode('cpu-select')}
            className="py-3 sm:py-4 bg-purple-600 text-white font-bold rounded-lg text-lg sm:text-xl hover:bg-purple-500"
          >
            {t.vsCpu}
          </button>
          {isOnlineAvailable && (
            <button
              onClick={handleOpenOnlineLobby}
              className="py-3 sm:py-4 bg-green-600 text-white font-bold rounded-lg text-lg sm:text-xl hover:bg-green-500"
            >
              {t.onlinePlay}
            </button>
          )}
        </div>

        <p className="text-gray-500 mt-6 sm:mt-8 text-xs sm:text-sm text-center">
          {t.tagline}
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            onClick={() => setAppPlayMode('howtoplay')}
            className="text-gray-400 text-xs underline hover:text-gray-300"
          >
            {t.howtoplay}
          </button>
          <button
            onClick={() => setAppPlayMode('about')}
            className="text-gray-400 text-xs underline hover:text-gray-300"
          >
            {t.about}
          </button>
          <button
            onClick={() => setAppPlayMode('contact')}
            className="text-gray-400 text-xs underline hover:text-gray-300"
          >
            {t.contact}
          </button>
          <button
            onClick={() => setAppPlayMode('privacy')}
            className="text-gray-400 text-xs underline hover:text-gray-300"
          >
            {t.privacy}
          </button>
        </div>
      </div>
    );
  }

  // プライバシーポリシー画面
  if (appPlayMode === 'privacy') {
    return (
      <PrivacyPolicy
        onBack={goToMenu}
        language={language}
      />
    );
  }

  // お問い合わせ画面
  if (appPlayMode === 'contact') {
    return (
      <Contact
        onBack={goToMenu}
        language={language}
      />
    );
  }

  // About画面
  if (appPlayMode === 'about') {
    return (
      <About
        onBack={goToMenu}
        language={language}
      />
    );
  }

  // 遊び方画面
  if (appPlayMode === 'howtoplay') {
    return (
      <HowToPlay
        onBack={goToMenu}
        language={language}
      />
    );
  }

  // CPU難易度選択画面
  if (appPlayMode === 'cpu-select') {
    return (
      <div className="min-h-screen bg-gray-900 flex flex-col items-center justify-center p-4">
        <h1 className="text-2xl sm:text-3xl font-bold text-white mb-6">{t.selectDifficulty}</h1>

        <div className="flex flex-col gap-2 sm:gap-3 w-48 sm:w-56">
          <button
            onClick={() => handleStartCpuGame('easy')}
            className="py-2 sm:py-3 bg-green-600 text-white font-bold rounded-lg hover:bg-green-500"
          >
            {t.easy}
          </button>
          <button
            onClick={() => handleStartCpuGame('normal')}
            className="py-2 sm:py-3 bg-yellow-600 text-white font-bold rounded-lg hover:bg-yellow-500"
          >
            {t.normal}
          </button>
          <button
            onClick={() => handleStartCpuGame('hard')}
            className="py-2 sm:py-3 bg-orange-600 text-white font-bold rounded-lg hover:bg-orange-500"
          >
            {t.hard}
          </button>
          <button
            onClick={() => handleStartCpuGame('expert')}
            className="py-2 sm:py-3 bg-red-600 text-white font-bold rounded-lg hover:bg-red-500"
          >
            {t.expert}
          </button>
        </div>

        <button
          onClick={() => setAppPlayMode('menu')}
          className="mt-6 px-4 py-2 text-sm bg-gray-700 text-white rounded hover:bg-gray-600"
        >
          {t.back}
        </button>
      </div>
    );
  }

  // オンラインロビー
  if (appPlayMode === 'online-lobby') {
    return (
      <OnlineLobby
        onBack={goToMenu}
        onGameStart={handleOnlineGameStart}
        language={language}
        notice={roomLostReason && { closed: t.roomLost, takenOver: t.takenOver, full: t.roomFull, unreadable: t.connectionError }[roomLostReason]}
        onNoticeRead={() => setRoomLostReason(null)}
        invitedRoomId={lobbyRoom?.id ?? null}
        resumeRoomId={lobbyRoom?.resume ? lobbyRoom.id : null}
      />
    );
  }

  // 勝敗と、その理由
  const loser = winner === 'black' ? t.white : t.black;
  const resultText = winner === 'draw'
    ? t.draw
    : winner === 'black' ? (isCpu ? t.youWin : t.blackWins) : (isCpu ? t.cpuWins : t.whiteWins);
  const reasonText = endReason && {
    noProgress: t.noProgress,
    noMoves: t.noMoves,
    resign: loser + t.resigned,
    left: loser + t.leftMatch,
    timeout: loser + t.timedOut,
  }[endReason];

  // オンラインの相手（観戦中は両方の席）の様子
  const awayText = (['black', 'white'] as const)
    .filter(color => color !== playerColor && !seats[color].connected)
    .map(color => {
      const { left } = seats[color];
      return isPlayer ? (left ? t.opponentLeft : t.opponentAway) : t[color] + (left ? t.leftMatch : t.playerAway);
    })
    .join(' / ');
  const canRematch = isPlayer && winner !== null && !seats[opponent].left;
  const rematchOffered = canRematch && rematch.includes(opponent);
  const rematchWaiting = canRematch && !rematchOffered && playerColor !== null && rematch.some(c => c === playerColor);

  const movesToDraw = NO_PUSH_OUT_LIMIT - movesSincePushOut;
  const statusText = isCpu && currentTurn === 'white' && !winner
    ? t.cpuThinking
    : sending
    ? t.sending
    : selectedPieceIds.length > 0
    ? (validMoves.length > 0 ? `${validMoves.length} ${validMoves.length === 1 ? t.move : t.moves}` : t.noTargets)
    : winner
    ? (rematchOffered ? t.rematchOffered : canRematch ? t.rematchHint : '')
    : isPlayer
    ? (isMyTurn ? t.yourTurn : t.opponentTurn)
    : isOnline
    ? t.spectator
    : t.tapPiece;

  // ゲーム画面（ローカル & CPU & オンライン共通）
  return (
    <div className="game-screen h-screen bg-gray-900 flex flex-col items-center py-2 px-2 overflow-hidden">
      <div className="game-top flex flex-col items-center">
        {/* タイトル */}
        <h1 className="text-xl sm:text-2xl font-bold text-white">{t.title}</h1>

        {/* オンライン情報 */}
        {isOnline && (
          <div className="text-xs text-center">
            <span className="text-gray-400">{t.room}: </span>
            <span className="text-yellow-400 font-mono">{roomId}</span>
            <span className="text-gray-400 ml-2">{t.you}: </span>
            <span className="text-white font-bold">
              {playerColor === 'spectator' || !playerColor ? t.spectator : t[playerColor]}
            </span>
            {(!connected || awayText) && (
              <span className="text-red-400 ml-2">{connected ? awayText : t.reconnecting}</span>
            )}
          </div>
        )}

        {/* CPU情報 */}
        {isCpu && (
          <div className="text-xs text-purple-400">
            vs {t.cpu} ({t[difficulty as keyof typeof t]})
          </div>
        )}

        {/* モード選択（ローカル/CPUのみ） */}
        {!isOnline && (
          <div className="flex gap-1 sm:gap-2">
            <button
              onClick={() => handleSetGameMode('wrestle')}
              className={`px-2 sm:px-3 py-1 rounded text-sm font-bold ${
                gameMode === 'wrestle'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
              }`}
            >
              {t.pushOut}
            </button>
            <button
              onClick={() => handleSetGameMode('lineup')}
              className={`px-2 sm:px-3 py-1 rounded text-sm font-bold ${
                gameMode === 'lineup'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
              }`}
            >
              {t.lineUp}
            </button>
          </div>
        )}

        {/* 勝利表示（絵文字なし） */}
        {winner && (
          <div className="winner-banner p-3 bg-gradient-to-r from-yellow-500 via-yellow-400 to-yellow-500 text-gray-900 text-xl font-bold rounded-lg shadow-lg">
            <div className="flex items-center justify-center">
              <span>{resultText}</span>
            </div>
            {reasonText && <p className="text-xs text-center">{reasonText}</p>}
          </div>
        )}

        {/* ゲーム情報 */}
        {(() => {
          const blackRemaining = pieces.filter(p => p.color === 'black').length;
          const whiteRemaining = pieces.filter(p => p.color === 'white').length;
          return (
            <div className="flex gap-4 text-white">
              <div className={`w-20 px-2 py-1 rounded flex items-center justify-between ${currentTurn === 'black' && !winner ? 'bg-yellow-600' : 'bg-gray-700'}`}>
                <span className="text-xs font-bold">{isCpu ? t.you : t.black}</span>
                <span className="text-lg font-mono font-bold">{blackRemaining}</span>
              </div>
              <div className={`w-20 px-2 py-1 rounded flex items-center justify-between ${currentTurn === 'white' && !winner ? 'bg-yellow-600' : 'bg-gray-700'}`}>
                <span className="text-xs font-bold">{isCpu ? t.cpu : t.white}</span>
                <span className="text-lg font-mono font-bold">{whiteRemaining}</span>
              </div>
            </div>
          );
        })()}
      </div>

      {/* ボード */}
      <div className="game-board flex-1 min-h-0 w-full max-w-md">
        <HexBoard
          pieces={pieces}
          selectedPieceIds={selectedPieceIds}
          highlightedCells={validMoves}
          lastMoved={lastMoved}
          onCellClick={handleCellClick}
        />
      </div>

      <div className="game-bottom flex flex-col items-center">
        {/* 選択情報 */}
        <div className="text-gray-400 text-xs sm:text-sm text-center">
          {failed && <p className="text-red-400" role="alert">{failed === 'move' ? t.moveFailed : t.actionFailed}</p>}
          {!winner && movesToDraw <= DRAW_WARNING && (
            <p className="text-yellow-400">{t.drawIn} {movesToDraw}</p>
          )}
          {statusText}
          {isOnline && turnEndsAt !== null && !winner && (
            <TurnTimer key={turnEndsAt} endsAt={turnEndsAt} label={t.timeLeft} always={!seats[currentTurn].connected} />
          )}
        </div>

        {/* ボタン */}
        <div className="flex gap-2 sm:gap-4">
          {!isOnline && (
            <button
              onClick={handleResetGame}
              className="px-3 py-1 text-sm bg-gray-700 text-white rounded hover:bg-gray-600"
            >
              {t.reset}
            </button>
          )}
          {isPlayer && !winner && (
            <button
              onClick={handleResign}
              disabled={!connected}
              className="px-3 py-1 text-sm bg-gray-700 text-white rounded hover:bg-gray-600 disabled:opacity-50"
            >
              {t.resign}
            </button>
          )}
          {/* 再戦は、対局者の両方が押すと始まる */}
          {canRematch && (
            <button
              onClick={handleRematch}
              disabled={!connected || rematchWaiting}
              className={`px-3 py-1 text-sm text-white rounded disabled:opacity-50 ${
                rematchOffered ? 'bg-green-600 hover:bg-green-500' : 'bg-gray-700 hover:bg-gray-600'
              }`}
            >
              {rematchWaiting ? t.rematchWaiting : t.rematch}
            </button>
          )}
          <button
            onClick={handleBackToMenu}
            className="px-3 py-1 text-sm bg-gray-700 text-white rounded hover:bg-gray-600"
          >
            {t.menu}
          </button>
        </div>
      </div>

      {confirmation && (
        <ConfirmDialog
          message={confirmation.message}
          confirmLabel={confirmation.label}
          cancelLabel={t.keepPlaying}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            setConfirmation(null);
            confirmation.action();
          }}
        />
      )}
    </div>
  );
}

export default App;
