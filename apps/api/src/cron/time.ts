export function nextPacificMidnight(now = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = fmt.formatToParts(now);
  const y = Number(parts.find(p => p.type === 'year')?.value);
  const m = Number(parts.find(p => p.type === 'month')?.value);
  const d = Number(parts.find(p => p.type === 'day')?.value);
  // start guess: next day 08:00 UTC (PST) then adjust
  let candidate = new Date(Date.UTC(y, m - 1, d + 1, 8, 0, 0));
  for (let i = 0; i < 4; i++) {
    const p = fmt.formatToParts(candidate);
    const py = Number(p.find(x=>x.type==='year')?.value);
    const pm = Number(p.find(x=>x.type==='month')?.value);
    const pd = Number(p.find(x=>x.type==='day')?.value);
    const hFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', hour12: false, minute:'2-digit' });
    const hp = hFmt.formatToParts(candidate);
    const hh = Number(hp.find(x=>x.type==='hour')?.value === '24' ? 0 : hp.find(x=>x.type==='hour')?.value);
    const mm = Number(hp.find(x=>x.type==='minute')?.value);
    const target = new Date(Date.UTC(y, m - 1, d + 1));
    const ty = target.getUTCFullYear(), tm = target.getUTCMonth()+1, td = target.getUTCDate();
    if (py === ty && pm === tm && pd === td && hh === 0 && mm === 0) return candidate.toISOString();
    // compute delta in minutes in Pacific
    const dayDelta = (Date.UTC(py, pm-1, pd) - Date.UTC(ty, tm-1, td)) / 86400000;
    const deltaMin = dayDelta * 1440 + hh * 60 + mm;
    candidate = new Date(candidate.getTime() - deltaMin * 60000);
  }
  return candidate.toISOString();
}
