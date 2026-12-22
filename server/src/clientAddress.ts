import { isIPv4, isIPv6 } from 'node:net';

// 接続元が分からないときの値。まとめて1つの接続元として数える
export const UNKNOWN_CLIENT = 'unknown';

// 接続元を数えるための値。IPv6 は1台に /64 がまるごと割り当てられるので、先頭の4区切りでまとめる。
export function clientNetwork(address: unknown): string {
  if (typeof address !== 'string') return UNKNOWN_CLIENT;
  const ip = address.trim();
  const v4 = /^::ffff:([\d.]+)$/i.exec(ip)?.[1] ?? ip;
  if (isIPv4(v4)) return v4;
  if (!isIPv6(ip)) return UNKNOWN_CLIENT;

  const [head, tail] = ip.split('%')[0].split('::');
  const before = head ? head.split(':') : [];
  const behind = tail ? tail.split(':') : [];
  const zeros = Array<string>(Math.max(0, 8 - before.length - behind.length)).fill('0');
  return [...before, ...zeros, ...behind].slice(0, 4).map(part => parseInt(part, 16).toString(16)).join(':');
}
