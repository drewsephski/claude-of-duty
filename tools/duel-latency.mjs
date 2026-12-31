// Correlate after collection. These two pages share an OS time origin.
// Simulation stamps identify poses, they cannot measure packet travel.
export function shotTimeline(own, peer, summarize) {
  const receipts = new Map(peer.incoming.map(row => [row[0], row]));
  const sent = new Map(peer.sends.map(row => [row[0], row]));
  const timeline = [];
  let index = 0;
  for (const [id, fire, info] of own.outgoing) {
    if (!info) continue;
    const row = receipts.get(id);
    const shot = { id, ...info, fire, receipt: row?.[1], resolved: row?.[2],
      outcome: row?.[3] ?? (row ? 'received' : 'pending') };
    // Anchor at the newer accepted bracket. Its delivery made the
    // interpolation possible. Never infer arrival of a lost packet.
    if (info.seen >= 0) {
      while (index < own.arrivals.length && own.arrivals[index][0] < info.seen - 1e-9) index++;
      const arrival = own.arrivals[index];
      const source = arrival && sent.get(arrival[0]);
      if (source && source[2] === info.seenLife && arrival[1] <= info.present &&
          arrival[0] - info.seen <= .100000001) {
        Object.assign(shot, { anchor: source[0], scheduled: source[1], movementSend: source[3],
          received: arrival[2], accepted: arrival[1] });
      }
    }
    timeline.push(shot);
  }
  const stages = {};
  for (const [name, start, end] of [
    ['movementTimer','scheduled','movementSend'], ['movementTransit','movementSend','received'],
    ['processing','received','accepted'], ['interpolation','accepted','present'], ['viewAge','present','fire'],
    ['trigger','press','fire'], ['reliableTimer','fire','wire'], ['reliableTransit','wire','receipt'],
    ['validation','receipt','resolved'], ['return','resolved','confirmed'], ['total','fire','confirmed']
  ]) {
    stages[name] = summarize(timeline.map(s => s[end] - s[start]).filter(Number.isFinite));
  }
  stages.bufferedBytes = summarize(timeline.map(s => s.buffered).filter(Number.isFinite));
  return { timeline, stages };
}
