export function formatMoney(value, currency = 'BDT') {
  const text = String(value ?? '0');
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const minor = fraction.padEnd(2, '0').slice(0, 2);
  const grouped = new Intl.NumberFormat('en-BD', { maximumFractionDigits: 0 }).format(BigInt(whole || '0'));

  if (currency === 'BDT') return `${negative ? '−' : ''}৳${grouped}.${minor}`;

  const parts = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).formatToParts(BigInt(whole || '0'));
  const formatted = parts.map((part) => part.type === 'fraction' ? minor : part.value).join('');
  return `${negative ? '−' : ''}${formatted}`;
}

export function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function monthEnd(month) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value, 0)).toISOString().slice(0, 10);
}

export function monthStartOffset(month, offset) {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, value - 1 + offset, 1));
  return `${date.toISOString().slice(0, 7)}-01`;
}
