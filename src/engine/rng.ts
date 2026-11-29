import type { GameState } from './types';

// Deterministic RNG (mulberry32) whose state lives in GameState.rng, so saves replay identically.
export function rand(s: { rng: number }): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const randInt = (s: { rng: number }, lo: number, hi: number) => lo + Math.floor(rand(s) * (hi - lo + 1));
export const chance = (s: { rng: number }, p: number) => rand(s) < p;
export function randNorm(s: { rng: number }, mean = 0, sd = 1): number {
  const u = Math.max(rand(s), 1e-9), v = rand(s);
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function pick<T>(s: { rng: number }, arr: T[]): T { return arr[Math.floor(rand(s) * arr.length)]; }
export function weighted<T>(s: { rng: number }, items: T[], w: (t: T) => number): T {
  let tot = 0; for (const i of items) tot += Math.max(0, w(i));
  let r = rand(s) * tot;
  for (const i of items) { r -= Math.max(0, w(i)); if (r <= 0) return i; }
  return items[items.length - 1];
}
export function shuffle<T>(s: { rng: number }, arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// Stable hash-based value in [0,1) that does not advance the RNG (for things that must not change between looks).
export function hash01(...parts: (string | number)[]): number {
  let h = 2166136261;
  const str = parts.join('|');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export function hashNorm(...parts: (string | number)[]): number {
  const u = Math.max(hash01(...parts, 'u'), 1e-9), v = hash01(...parts, 'v');
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export const nextId = (s: GameState, prefix: string) => `${prefix}${++s.uid}`;
