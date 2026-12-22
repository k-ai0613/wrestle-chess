import { Capacitor } from '@capacitor/core';
import { sanitizeRoomId } from './validation';

// 画面を直接開くリンク。?room=ABC234（対戦の招待）と ?page=privacy など（説明のページ）

const PAGES = ['howtoplay', 'about', 'contact', 'privacy'] as const;
export type InfoPage = (typeof PAGES)[number];

export function readEntryLink(): { page: InfoPage | null; roomId: string | null } {
  const params = new URLSearchParams(window.location.search);
  return {
    page: PAGES.find(page => page === params.get('page')) ?? null,
    roomId: sanitizeRoomId(params.get('room') ?? '') || null,
  };
}

// 使い終わったリンクの指定をアドレスから消す（再読み込みで同じ画面に戻らないように）
export function clearEntryLink(): void {
  if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
}

// アプリの中のアドレスはほかの端末から開けないので、招待リンクは Web 版だけ
export function inviteUrl(roomId: string): string | null {
  if (Capacitor.isNativePlatform()) return null;
  return `${window.location.origin}${window.location.pathname}?room=${roomId}`;
}
