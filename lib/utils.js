import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

const DEFAULT_PHONE_PREFIX = '+38';

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export function normalizeUaPhone(value, { allowEmptyPrefix = true } = {}) {
  const digits = String(value || '').replace(/\D/g, '');

  if (!digits) {
    return allowEmptyPrefix ? DEFAULT_PHONE_PREFIX : '';
  }

  if (digits.startsWith('380')) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('38')) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('0')) return `+38${digits.slice(0, 10)}`;
  if (digits.length === 9) return `+380${digits}`;
  return `+38${digits.slice(0, 10)}`;
}

export function formatUkDate(date, fallback = '—') {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleDateString('uk-UA', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export function formatUkDateTime(date, fallback = '—') {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function roundCurrency(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function formatPhoneForInput(value) {
  return normalizeUaPhone(value);
}
