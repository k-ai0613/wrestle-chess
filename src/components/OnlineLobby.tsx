import { useState } from 'react';
import { useOnlineStore } from '../store/onlineStore';
import { createRoom, joinRoom } from '../services/socket';
import { enterRoom } from '../hooks/useOnlineGame';
import type { GameMode } from '../types';
import type { RoomResponse } from '../utils/onlineProtocol';
import { sanitizeRoomId, isValidRoomId } from '../utils/validation';
import { getTranslations, type Language } from '../utils/i18n';

interface OnlineLobbyProps {
  onBack: () => void;
  language: Language;
  notice: string | null; // 前の対戦が終わった理由など
}

export function OnlineLobby({ onBack, language, notice }: OnlineLobbyProps) {
  const t = getTranslations(language);
  const [joinRoomId, setJoinRoomId] = useState('');
  const [gameMode, setGameMode] = useState<GameMode>('wrestle');
  const [loading, setLoading] = useState<'create' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(notice);
  const { roomId } = useOnlineStore();

  const run = async (kind: 'create' | 'join', request: () => Promise<RoomResponse>) => {
    setLoading(kind);
    setError(null);
    try {
      const res = await request();
      if (res.success) enterRoom(res); // 相手がそろうとサーバーから盤面が届き、対局画面に切り替わる
      else setError(res.error === 'ROOM_NOT_FOUND' ? t.roomNotFound : t.connectionError);
    } catch {
      setError(t.connectionError);
    }
    setLoading(null);
  };

  const handleJoin = () => {
    if (!isValidRoomId(joinRoomId)) {
      setError(t.invalidRoomId);
      return;
    }
    void run('join', () => joinRoom(joinRoomId, null));
  };

  return (
    <div className="h-screen bg-gray-900 flex flex-col items-center justify-center p-3 sm:p-4 overflow-hidden">
      <h1 className="text-2xl sm:text-3xl font-bold text-white mb-4 sm:mb-6">{t.onlinePlay}</h1>

      {roomId ? (
        // 待機画面
        <div className="bg-gray-800 p-4 sm:p-6 rounded-lg text-center">
          <h2 className="text-lg sm:text-xl text-white mb-3">{t.waiting}</h2>
          <div className="bg-gray-700 p-3 rounded mb-3">
            <p className="text-gray-400 text-xs sm:text-sm">{t.roomId}:</p>
            <p className="text-xl sm:text-2xl font-mono text-yellow-400" data-testid="room-id">{roomId}</p>
          </div>
          <p className="text-gray-400 text-xs">{t.shareId}</p>
        </div>
      ) : (
        // ロビー画面
        <div className="bg-gray-800 p-4 sm:p-6 rounded-lg w-full max-w-sm sm:max-w-md">
          {/* ルーム作成 */}
          <div className="mb-4 sm:mb-6">
            <h2 className="text-lg sm:text-xl text-white mb-3">{t.createRoom}</h2>
            <div className="flex gap-2 mb-3">
              {(['wrestle', 'lineup'] as const).map(mode => (
                <button
                  key={mode}
                  onClick={() => setGameMode(mode)}
                  aria-pressed={gameMode === mode}
                  className={`flex-1 py-2 rounded text-sm font-bold ${
                    gameMode === mode ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                  }`}
                >
                  {mode === 'wrestle' ? t.pushOut : t.lineUp}
                </button>
              ))}
            </div>
            <button
              onClick={() => void run('create', () => createRoom(gameMode))}
              disabled={loading !== null}
              className="w-full py-2 sm:py-3 bg-blue-600 text-white font-bold rounded hover:bg-blue-500 disabled:opacity-50"
            >
              {loading === 'create' ? t.creating : t.createRoom}
            </button>
          </div>

          <div className="border-t border-gray-700 my-4"></div>

          {/* ルーム参加 */}
          <div>
            <h2 className="text-lg sm:text-xl text-white mb-3">{t.joinRoom}</h2>
            <input
              type="text"
              value={joinRoomId}
              onChange={(e) => setJoinRoomId(sanitizeRoomId(e.target.value))}
              placeholder={t.enterRoomId}
              className="w-full p-2 sm:p-3 mb-3 bg-gray-700 text-white rounded font-mono text-center text-lg sm:text-xl"
              maxLength={6}
              autoComplete="off"
              spellCheck={false}
            />
            <button
              onClick={handleJoin}
              disabled={loading !== null}
              className="w-full py-2 sm:py-3 bg-green-600 text-white font-bold rounded hover:bg-green-500 disabled:opacity-50"
            >
              {loading === 'join' ? t.joining : t.joinRoom}
            </button>
          </div>

          {loading && <p className="mt-3 text-gray-400 text-xs text-center">{t.slowServer}</p>}
        </div>
      )}

      {/* エラー表示 */}
      {error && (
        <div className="mt-3 p-3 bg-red-600 text-white text-sm rounded" role="alert">
          {error}
        </div>
      )}

      {/* 戻るボタン */}
      <button
        onClick={onBack}
        className="mt-4 sm:mt-6 px-4 py-2 text-sm bg-gray-700 text-white rounded hover:bg-gray-600"
      >
        {t.back}
      </button>
    </div>
  );
}
