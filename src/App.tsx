import { useState, useEffect, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { HexBoard } from './components/HexBoard';
import { OnlineLobby } from './components/OnlineLobby';
import { PrivacyPolicy } from './components/PrivacyPolicy';
import { Contact } from './components/Contact';
import { About } from './components/About';
import { HowToPlay } from './components/HowToPlay';
import { useGameStore } from './store/gameStore';
import { useOnlineStore } from './store/onlineStore';
import type { HexCoord, Difficulty } from './types';
import { coordEquals } from './utils/hexUtils';
import { isOnlineAvailable, sendMove, resetGame as resetOnlineGame } from './services/socket';
import { useOnlineGame } from './hooks/useOnlineGame';
import { getTranslations, detectLanguage, type Language } from './utils/i18n';

type AppPlayMode = 'menu' | 'local' | 'cpu' | 'cpu-select' | 'online-lobby' | 'online-game' | 'privacy' | 'contact' | 'about' | 'howtoplay';

function App() {
  const [appPlayMode, setAppPlayMode] = useState<AppPlayMode>('menu');
  const [onlineNotice, setOnlineNotice] = useState<string | null>(null);
  const [language, setLanguage] = useState<Language>(detectLanguage());
  const t = getTranslations(language);

  const {
    pieces,
    selectedPieceIds,
    currentTurn,
    gameMode,
    difficulty,
    winner,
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

  const { roomId, playerColor, connected, opponentConnected } = useOnlineStore();

  const isOnline = appPlayMode === 'online-game';
  const isCpu = appPlayMode === 'cpu';
  const isMyTurn = !isOnline || playerColor === currentTurn;

  const handleOnlineGameStart = useCallback(() => setAppPlayMode('online-game'), []);
  const handleOnlineRoomLost = useCallback(() => {
    useOnlineStore.getState().reset();
    setOnlineNotice(t.roomLost);
    setAppPlayMode('online-lobby');
  }, [t.roomLost]);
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
    if (isCpu && currentTurn === 'white') return; // CPUのターン中は操作不可

    if (validMoves.some(m => coordEquals(m, coord))) {
      if (isOnline) {
        // 盤面はサーバーの判定を待って更新する
        const pieceId = selectedPieceIds[0];
        clearSelection();
        sendMove(pieceId, coord).catch(() => {
          // 応答がなければ通信が切れている。再接続するとサーバーの盤面が届く
        });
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

  const handleBackToMenu = useCallback(() => {
    setAppPlayMode('menu');
    resetGame();
  }, [resetGame]);

  // Android のハードウェア戻るボタン。既定の動作（即アプリ終了）を、画面遷移に合わせて上書きする
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = CapacitorApp.addListener('backButton', () => {
      if (appPlayMode === 'menu') {
        CapacitorApp.exitApp();
      } else {
        handleBackToMenu();
      }
    });
    return () => {
      listener.then((handle) => handle.remove());
    };
  }, [appPlayMode, handleBackToMenu]);

  const handleResetGame = () => {
    if (isOnline) {
      resetOnlineGame().catch(() => {});
    } else {
      resetGame();
    }
  };

  const handleStartLocalGame = () => {
    setPlayMode('local'); // 直前がCPU対戦だと、白のコマを選べないままになる
    resetGame();
    setAppPlayMode('local');
  };

  const handleOpenOnlineLobby = () => {
    setOnlineNotice(null);
    setAppPlayMode('online-lobby');
  };

  const handleStartCpuGame = (diff: Difficulty) => {
    startCpuGame(diff);
    setAppPlayMode('cpu');
  };

  // メニュー画面
  if (appPlayMode === 'menu') {
    return (
      <div className="relative h-screen bg-gray-900 flex flex-col items-center justify-center p-4 overflow-hidden">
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
            {language === 'ja' ? '遊び方' : 'How to Play'}
          </button>
          <button
            onClick={() => setAppPlayMode('about')}
            className="text-gray-400 text-xs underline hover:text-gray-300"
          >
            {language === 'ja' ? 'このゲームについて' : 'About'}
          </button>
          <button
            onClick={() => setAppPlayMode('contact')}
            className="text-gray-400 text-xs underline hover:text-gray-300"
          >
            {language === 'ja' ? 'お問い合わせ' : 'Contact'}
          </button>
          <button
            onClick={() => setAppPlayMode('privacy')}
            className="text-gray-400 text-xs underline hover:text-gray-300"
          >
            {language === 'ja' ? 'プライバシーポリシー' : 'Privacy Policy'}
          </button>
        </div>
      </div>
    );
  }

  // プライバシーポリシー画面
  if (appPlayMode === 'privacy') {
    return (
      <PrivacyPolicy
        onBack={() => setAppPlayMode('menu')}
        language={language}
      />
    );
  }

  // お問い合わせ画面
  if (appPlayMode === 'contact') {
    return (
      <Contact
        onBack={() => setAppPlayMode('menu')}
        language={language}
      />
    );
  }

  // About画面
  if (appPlayMode === 'about') {
    return (
      <About
        onBack={() => setAppPlayMode('menu')}
        language={language}
      />
    );
  }

  // 遊び方画面
  if (appPlayMode === 'howtoplay') {
    return (
      <HowToPlay
        onBack={() => setAppPlayMode('menu')}
        language={language}
      />
    );
  }

  // CPU難易度選択画面
  if (appPlayMode === 'cpu-select') {
    return (
      <div className="h-screen bg-gray-900 flex flex-col items-center justify-center p-4 overflow-hidden">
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
        onBack={handleBackToMenu}
        language={language}
        notice={onlineNotice}
      />
    );
  }

  // ゲーム画面（ローカル & CPU & オンライン共通）
  return (
    <div className="h-screen bg-gray-900 flex flex-col items-center justify-between py-2 px-2 overflow-hidden">
      {/* タイトル */}
      <h1 className="text-xl sm:text-2xl font-bold text-white">{t.title}</h1>

      {/* オンライン情報 */}
      {isOnline && (
        <div className="text-xs">
          <span className="text-gray-400">{t.room}: </span>
          <span className="text-yellow-400 font-mono">{roomId}</span>
          <span className="text-gray-400 ml-2">{t.you}: </span>
          <span className="text-white font-bold">
            {playerColor === 'spectator' || !playerColor ? t.spectator : t[playerColor]}
          </span>
          {(!connected || !opponentConnected) && (
            <span className="text-red-400 ml-2">{connected ? t.opponentAway : t.reconnecting}</span>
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
            onClick={() => setGameMode('wrestle')}
            className={`px-2 sm:px-3 py-1 rounded text-sm font-bold ${
              gameMode === 'wrestle'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
            }`}
          >
            {t.pushOut}
          </button>
          <button
            onClick={() => setGameMode('lineup')}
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
            <span>{winner === 'black' ? (isCpu ? t.youWin : t.blackWins) : (isCpu ? t.cpuWins : t.whiteWins)}</span>
          </div>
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

      {/* ボード */}
      <div className="flex-1 w-full max-w-md flex items-center justify-center">
        <div className="w-full aspect-square">
          <HexBoard
            pieces={pieces}
            selectedPieceIds={selectedPieceIds}
            highlightedCells={validMoves}
            onCellClick={handleCellClick}
          />
        </div>
      </div>

      {/* 選択情報 */}
      <div className="text-gray-400 text-xs sm:text-sm">
        {isCpu && currentTurn === 'white' && !winner
          ? t.cpuThinking
          : selectedPieceIds.length > 0
          ? `${validMoves.length} ${t.moves}`
          : isOnline && !winner && playerColor !== 'spectator'
          ? (isMyTurn ? t.yourTurn : t.opponentTurn)
          : t.tapPiece}
      </div>

      {/* ボタン */}
      <div className="flex gap-2 sm:gap-4">
        {/* オンラインでは、決着後に対局者だけがもう一度始められる */}
        {(!isOnline || (winner && playerColor !== 'spectator')) && (
          <button
            onClick={handleResetGame}
            className="px-3 py-1 text-sm bg-gray-700 text-white rounded hover:bg-gray-600"
          >
            {isOnline ? t.rematch : t.reset}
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
  );
}

export default App;
