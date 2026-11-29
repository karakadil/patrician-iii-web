export const TICKS_PER_DAY = 256;
const monthLengths = [31,28,31,30,31,30,31,31,30,31,30,31];

export function gameDate(ticks) {
  if (!Number.isInteger(ticks) || ticks < 0 || ticks > 0xffffffff) throw new Error('Некорректное игровое время.');
  const days = Math.floor(ticks / TICKS_PER_DAY);
  let day = days % 365;
  let month = 0;
  while (day >= monthLengths[month]) day -= monthLengths[month++];
  return {year: Math.floor(days / 365), month: month + 1, day: day + 1};
}

export function townAtTick(ticks, townCount) {
  if (!Number.isInteger(townCount) || townCount < 0 || townCount > 40) throw new Error('Некорректное число городов.');
  const slot = ticks & 255;
  let town = -1;
  if (slot % 8 === 3) town = (slot + 255) >> 3;
  if (slot % 8 === 7) town = slot >> 3;
  return town >= 0 && town < townCount ? town : null;
}
