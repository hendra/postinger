export interface CsvParseResult {
  headers: string[];
  rows: Record<string, string>[];
  errors: string[];
}

function stripBom(s: string) { return s.replace(/^\uFEFF/, ''); }

export function parseCsv(text: string, maxRows: number): CsvParseResult {
  const errors: string[] = [];
  const input = stripBom(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { field += '"'; i++; continue; }
      if (ch === '"') { inQuotes = false; continue; }
      field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n') {
      row.push(field); field = '';
      if (!(row.length === 1 && row[0].trim() === '')) rows.push(row);
      row = [];
      if (rows.length > maxRows + 1) break; // header + rows
      continue;
    }
    field += ch;
  }
  // last field/row
  if (inQuotes) errors.push('CSV tidak valid: kutipan (quote) tidak ditutup.');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (!(row.length === 1 && row[0].trim() === '')) rows.push(row);
  }

  if (rows.length === 0) return { headers: [], rows: [], errors: ['CSV kosong.'] };
  const headers = rows[0].map((h) => h.trim());
  const dataRows = rows.slice(1);
  if (dataRows.length > maxRows) {
    errors.push(`Maksimal ${maxRows} baris per impor.`);
  }
  const limited = dataRows.slice(0, maxRows);
  const objects = limited.map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => { obj[h] = (r[idx] ?? '').trim(); });
    return obj;
  });
  return { headers, rows: objects, errors };
}

export function csvTemplate(): string {
  const headers = ['caption','scheduled_at','timezone','target_accounts','media_filename','media_urls','youtube_title','youtube_privacy','tiktok_privacy','tiktok_music_consent','status'];
  const sample = [
    'Promo kopi pagi #kopi','2026-12-20T09:00:00','Asia/Jakarta','instagram:@akun_ig','foto-kopi.jpg','','','','','','scheduled',
  ];
  return headers.join(',') + '\n' + sample.map((v) => `"${v.replace(/"/g,'""')}"`).join(',') + '\n';
}
