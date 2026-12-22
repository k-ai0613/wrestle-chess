import { useEffect, useState } from 'react';

interface TurnTimerProps {
  endsAt: number;
  label: string;
  always: boolean; // false なら、残り1分を切ってから出す
}

export function TurnTimer({ endsAt, label, always }: TurnTimerProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
  if (!always && seconds > 60) return null;
  return (
    <span role="timer" className="ml-2 text-yellow-400 font-mono">
      {label} {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  );
}
