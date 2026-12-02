import { readSession } from './sessionStorage';

const EMPTY_TABLE_LABEL = '\u2014';

export function tableLabel(tableToken) {
  const queryLabel = new URLSearchParams(window.location.search).get('tableNumber')?.trim();
  const storedLabel = readSession('smartdine_table_number').trim();

  if (queryLabel) return queryLabel;
  if (storedLabel) return storedLabel;
  if (!tableToken) return EMPTY_TABLE_LABEL;
  if (tableToken.startsWith('manual:')) return tableToken.slice('manual:'.length) || EMPTY_TABLE_LABEL;

  return tableToken.length < 20 ? tableToken : 'Selected';
}
