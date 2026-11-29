const f32 = Math.fround;

// Amount and stock use the engine's internal units. A quote never moves cargo.
export function quoteTrade(data, {direction, wareId, stock, amount, thresholds,
  difficulty, marketOpen, specialWareId}) {
  if (!['buy','sell'].includes(direction) || !Number.isInteger(wareId) || !data.wares[wareId] ||
      !Number.isInteger(stock) || stock < -0x80000000 || stock > 0x7fffffff ||
      !Number.isInteger(amount) || amount < 0 || amount > 0x7fffffff ||
      typeof marketOpen !== 'boolean') throw new Error('Неверные параметры сделки.');
  const buying = direction === 'buy';
  if (!buying && ![0,1,2].includes(difficulty)) throw new Error('Не задана сложность торговли.');
  const {lotSize, basePrice} = data.wares[wareId];
  if (!amount || !marketOpen || (buying && stock < lotSize)) return 0;
  const low = buying ? Math.max(0, stock - amount) : Math.max(0,stock);
  const high = buying ? stock : stock + amount;
  if (high > 0x7fffffff) throw new Error('Переполнение запаса.');
  if (thresholds?.length !== 4 || !Array.from(thresholds).every((n,i) =>
    Number.isInteger(n) && n > (i ? thresholds[i-1] : 0))) throw new Error('Неверные пороги цен.');

  const factors = buying ? data.buyFactors : [data.difficultyFactors[difficulty], ...data.sellFactors];
  if (low >= thresholds[3]) return Math.trunc(f32(high-low) * basePrice * factors[4]) | 0;
  let weighted = 0;
  for (let i = 0; i < 5; i++) {
    const start = i === 0 ? 0 : thresholds[i-1];
    const end = i === 4 ? Infinity : thresholds[i];
    const left = Math.max(low, start);
    const right = Math.min(high, end);
    if (right <= left && !(i === 0 && high < 0)) continue;
    const slope = i === 4 ? 0 : f32((factors[i+1] - factors[i]) / f32(end-start));
    const intercept = f32(factors[i] - f32(start)*slope);
    const factor = f32(intercept + 0.5*f32((left+right)|0)*slope);
    weighted = f32(weighted + f32(right-left)*factor);
  }
  const shortage = buying ? f32(f32(Math.max(0, amount - stock)) * factors[0]) : 0;
  const premium = buying && wareId === specialWareId ? data.specialBuyFactor : 1;
  return Math.trunc((weighted+shortage) * basePrice * premium) | 0;
}
