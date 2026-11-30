export const bull = n => n === 55 ? 7 : n % 11 === 0 ? 5 : n % 10 === 0 ? 3 : n % 5 === 0 ? 2 : 1;
export const deck = () => Array.from({length:104},(_,i)=>i+1);
export const rowScore = (row, values, fallback) => row.reduce((total,n)=>total+(values?.[n] ?? fallback ?? bull(n)),0);

export function targetRow(rows, card) {
  let best = -1;
  for (const [index,row] of rows.entries()) {
    if (row.at(-1)<card && (best<0 || row.at(-1)>rows[best].at(-1))) best=index;
  }
  return best;
}

export function cheapestRow(rows, values, fallback) {
  return rows.reduce((best,row,index)=>rowScore(row,values,fallback)<rowScore(rows[best],values,fallback)?index:best,0);
}

export function placeCard(rows, card, index, capacity=5, values, fallback) {
  const taking=targetRow(rows,card)<0 || rows[index].length>=capacity;
  const penalty=taking?rowScore(rows[index],values,fallback):0;
  if (taking) rows[index]=[card]; else rows[index].push(card);
  return penalty;
}
