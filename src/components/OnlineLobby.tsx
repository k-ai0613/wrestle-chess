import { useEffect, useRef, useState } from 'react';
import { isSeatUnsure, useOnlineStore } from '../store/onlineStore';
import { createRoom, type OnReply } from '../services/socket';
import { enterRoom, joinWithSavedSeat } from '../hooks/useOnlineGame';
import type { GameMode } from '../types';
import type { OnlineErrorCode, RoomResponse } from '../utils/onlineProtocol';
import { findRoomId, inviteUrl } from '../utils/entryLink';
import { isValidRoomId } from '../utils/validation';
import { getTranslations, type Language } from '../utils/i18n';

interface OnlineLobbyProps {
  onBack: () => void;
  onGameStart: () => void;
  language: Language;
  notice: string | null; // 前の対戦が終わった理由など
  onNoticeRead: () => void;
  invitedRoomId: string | null; // 招待リンクで開いた部屋
  resumeRoomId: string | null; // すぐに戻る部屋
}

export function OnlineLobby({
  onBack, onGameStart, language, notice, onNoticeRead, invitedRoomId, resumeRoomId,
}: OnlineLobbyProps) {
  const t = getTranslations(language);
  const [joinRoomId, setJoinRoomId] = useState(resumeRoomId ?? invitedRoomId ?? '');
  const [gameMode, setGameMode] = useState<GameMode>('wrestle');
  const [loading, setLoading] = useState<'create' | 'join' | null>(resumeRoomId ? 'join' : null);
  const [error, setError] = useState<OnlineErrorCode | 'INVALID_ROOM_ID' | 'CONNECTION' | null>(null);
  const [copyResult, setCopyResult] = useState<string | null>(null);
  const online = useOnlineStore();
  const { roomId, playerColor, connected, seats } = online;

  // 席に着く返事が無くても、つなぎ直して席が決まるか、部屋が無くなったと分かったら、もう知らせない
  const isSettled = roomId ? !isSeatUnsure(online) : notice !== null;
  if (isSettled && (error === 'CONNECTION' || error === 'INVALID_REQUEST')) setError(null);

  // 返事を待つ間に「戻る」を押したら、後から届いた返事では部屋に入らない
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  const errorText: Record<NonNullable<typeof error>, string> = {
    ROOM_NOT_FOUND: t.roomNotFound,
    ROOM_FULL: t.roomFull,
    SEAT_TAKEN: t.takenOver,
    TOO_MANY_ROOMS: t.tooManyRooms,
    SERVER_BUSY: t.serverBusy,
    INVALID_REQUEST: t.connectionError,
    INVALID_ROOM_ID: t.invalidRoomId,
    CONNECTION: t.connectionError,
  };

  const finish = (res: RoomResponse | null) => {
    // 相手がそろうとサーバーから盤面が届き、対局画面に切り替わる
    if (res?.success) enterRoom(res, onGameStart);
    else setError(res ? res.error : 'CONNECTION');
    setLoading(null);
  };

  const run = (kind: 'create' | 'join', request: (onReply: OnReply) => Promise<void>) => {
    setLoading(kind);
    setError(null);
    setCopyResult(null);
    onNoticeRead();
    const settle = (res: RoomResponse | null) => {
      if (isOpen.current) finish(res);
    };
    request(settle).catch(() => settle(null));
  };

  useEffect(() => {
    if (!resumeRoomId) return;
    let cancelled = false;
    const settle = (res: RoomResponse | null) => {
      if (!cancelled) finish(res);
    };
    joinWithSavedSeat(resumeRoomId, settle).catch(() => settle(null));
    return () => {
      cancelled = true;
    };
    // 開いた直後に1回だけ戻る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleJoin = () => {
    const id = findRoomId(joinRoomId); // 変換が確定する前に、送信されることもある
    if (!isValidRoomId(id)) {
      setError('INVALID_ROOM_ID');
      return;
    }
    run('join', onReply => joinWithSavedSeat(id, onReply));
  };

  const url = roomId && inviteUrl(roomId);
  const handleShare = () => {
    // 共有の画面を閉じただけでもエラーになるので、何も出さない
    navigator.share({ text: `${t.inviteText} ${roomId}`, ...(url ? { url } : {}) }).catch(() => {});
  };
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url || roomId!);
      setCopyResult(t.copied);
    } catch {
      setCopyResult(t.copyFailed);
    }
  };

  const message = error ? errorText[error] : notice;

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col items-center justify-center p-3 sm:p-4">
      <h1 className="text-2xl sm:text-3xl font-bold text-white mb-4 sm:mb-6">{t.onlinePlay}</h1>

      {roomId ? (
        // 待機画面
        <div className="bg-gray-800 p-4 sm:p-6 rounded-lg text-center max-w-sm">
          <h2 className="text-lg sm:text-xl text-white mb-3">
            {!connected
              ? t.reconnecting
              : playerColor === 'spectator' ? t.waitingAsSpectator
              : playerColor === 'white' ? t.waitingHost
              : t.waiting}
          </h2>
          <div className="bg-gray-700 p-3 rounded mb-3">
            <p className="text-gray-400 text-xs sm:text-sm">{t.roomId}:</p>
            <p className="text-xl sm:text-2xl font-mono text-yellow-400" data-testid="room-id">{roomId}</p>
          </div>
          {playerColor === 'black' && (
            <>
              <div className="flex gap-2 mb-3">
                {'share' in navigator && (
                  <button
                    onClick={handleShare}
                    className="flex-1 py-2 bg-green-600 text-white text-sm font-bold rounded hover:bg-green-500"
                  >
                    {t.share}
                  </button>
                )}
                <button
                  onClick={() => void handleCopy()}
                  className="flex-1 py-2 bg-blue-600 text-white text-sm font-bold rounded hover:bg-blue-500"
                >
                  {url ? t.copyLink : t.copyId}
                </button>
              </div>
              <p className="text-gray-400 text-xs" role="status">{copyResult ?? t.shareId}</p>
              <p className="text-gray-400 text-xs mt-2">{t.roomStays}</p>
            </>
          )}
          {playerColor === 'spectator' && connected && !seats.white.connected && (
            // 別の画面で先に開いていた席が空いたとき（招待リンクを開き直した場合など）
            <button
              onClick={() => run('join', onReply => joinWithSavedSeat(roomId, onReply))}
              disabled={loading !== null}
              className="w-full py-2 bg-green-600 text-white text-sm font-bold rounded hover:bg-green-500 disabled:opacity-50"
            >
              {t.takeSeat}
            </button>
          )}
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
              onClick={() => run('create', onReply => createRoom(gameMode, onReply))}
              disabled={loading !== null}
              className="w-full py-2 sm:py-3 bg-blue-600 text-white font-bold rounded hover:bg-blue-500 disabled:opacity-50"
            >
              {loading === 'create' ? t.creating : t.createRoom}
            </button>
          </div>

          <div className="border-t border-gray-700 my-4"></div>

          {/* ルーム参加 */}
          <form onSubmit={(e) => {
            e.preventDefault();
            handleJoin();
          }}>
            <h2 className="text-lg sm:text-xl text-white mb-3">{t.joinRoom}</h2>
            <input
              type="text"
              value={joinRoomId}
              onChange={(e) => {
                // 日本語入力の変換中に書き換えると、文字が重なって入る
                const { isComposing } = e.nativeEvent as InputEvent;
                setJoinRoomId(isComposing ? e.target.value : findRoomId(e.target.value));
              }}
              onCompositionEnd={(e) => setJoinRoomId(findRoomId(e.currentTarget.value))}
              placeholder={t.enterRoomId}
              className="w-full p-2 sm:p-3 mb-3 bg-gray-700 text-white rounded font-mono text-center text-lg sm:text-xl"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="submit"
              disabled={loading !== null}
              className="w-full py-2 sm:py-3 bg-green-600 text-white font-bold rounded hover:bg-green-500 disabled:opacity-50"
            >
              {loading === 'join' ? t.joining : t.joinRoom}
            </button>
          </form>

          {loading && <p className="mt-3 text-gray-400 text-xs text-center">{t.slowServer}</p>}
        </div>
      )}

      {/* エラー表示 */}
      {message && (
        <div className="mt-3 p-3 bg-red-600 text-white text-sm rounded" role="alert">
          {message}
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
