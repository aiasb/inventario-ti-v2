function escapeCell(value) {
  let text = String(value ?? '');
  if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function sendCsv(res, filename, header, rows) {
  res.attachment(filename).type('text/csv');
  res.send('\uFEFF' + [header, ...rows].map((row) => row.map(escapeCell).join(';')).join('\r\n'));
}
