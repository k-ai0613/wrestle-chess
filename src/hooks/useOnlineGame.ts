import { useEffect } from 'react';
import type { GameState } from '../types';
import type { RoomResponse } from '../utils/onlineProtocol';
import { getSocket, joinRoom, leaveAndDisconnect } from '../services/socket';
import { useOnlineStore } from '../store/onlineStore';
import { useGameStore } from '../store/gameStore';
import { isValidGameState } from '../utils/validation';

function showGameState(state: GameState): void {
  if (!isValidGameState(state)) {
    console.error('サーバーから不正な盤面を受け取りました');
    return;
  }
  // サーバーの盤面で上書きする。playMode・difficulty は画面側の値なので 'local' に固定する
  useGameStore.setState({ ...state, playMode: 'local', selectedPieceIds: [] });
}

export function enterRoom(res: Extract<RoomResponse, { success: true }>): void {
  useOnlineStore.getState().update({
    roomId: res.roomId,
    token: res.token,
    playerColor: res.color,
    connected: true,
    opponentConnected: res.opponentConnected,
  });
  if (res.gameState) showGameState(res.gameState);
}

// ロビーと対局の両方の間、接続とイベントの受信を保つ
export function useOnlineGame(active: boolean, onGameStart: () => void, onRoomLost: () => void): void {
  useEffect(() => {
    if (!active) return;
    const socket = getSocket();
    const { update, reset } = useOnlineStore.getState();

    const handleConnect = async () => {
      update({ connected: true });
      // 電波の切り替わりなどで再接続したときは、合言葉で同じ席に戻る
      const { roomId, token } = useOnlineStore.getState();
      if (!roomId) return;
      try {
        const res = await joinRoom(roomId, token);
        if (res.success) enterRoom(res);
        else onRoomLost();
      } catch {
        // 応答がなければ、次の再接続でもう一度試す
      }
    };
    const handleDisconnect = () => update({ connected: false });

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('gameState', (state) => {
      showGameState(state);
      onGameStart();
    });
    socket.on('playerStatus', ({ color, connected }) => {
      if (color !== useOnlineStore.getState().playerColor) update({ opponentConnected: connected });
    });

    return () => {
      socket.removeAllListeners();
      leaveAndDisconnect();
      reset();
    };
  }, [active, onGameStart, onRoomLost]);
}
