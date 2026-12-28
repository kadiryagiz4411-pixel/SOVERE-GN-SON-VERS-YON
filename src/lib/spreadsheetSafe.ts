/** Keep spreadsheet cells as text when a value could be read as a formula. */
export function spreadsheetSafeText(value: unknown): string {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export function csvQuotedCell(value: unknown): string {
  return `"${spreadsheetSafeText(value).replace(/"/g, '""')}"`;
}

export function csvCell(value: unknown): string {
  const text = spreadsheetSafeText(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}
