import { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

interface AdBannerProps {
  slot: string;
  format?: 'auto' | 'horizontal' | 'vertical' | 'rectangle';
  responsive?: boolean;
}

export function AdBanner({ slot, format = 'auto', responsive = true }: AdBannerProps) {
  const pushed = useRef(false);
  // AdSense はアプリへの組み込みが認められていないため、ネイティブアプリでは何も表示しない
  const isNative = Capacitor.isNativePlatform();

  useEffect(() => {
    if (isNative || pushed.current) return;
    try {
      // 広告の部品がまだ届いていなくても、ここに入れておけば届いたときに処理される
      (window.adsbygoogle ??= []).push({});
      pushed.current = true;
    } catch (e) {
      console.error('AdSense error:', e);
    }
  }, [isNative]);

  if (isNative) return null;

  return (
    <div className="ad-container my-4">
      <ins
        className="adsbygoogle"
        style={{ display: 'block' }}
        data-ad-client="ca-pub-4697036546722306"
        data-ad-slot={slot}
        data-ad-format={format}
        data-full-width-responsive={responsive ? 'true' : 'false'}
      />
    </div>
  );
}
