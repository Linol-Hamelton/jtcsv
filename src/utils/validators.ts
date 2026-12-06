export function isEmail(value: string): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const email = value.trim();
  const at = email.indexOf('@');
  const dot = email.indexOf('.', at + 2);
  return at > 0 && at === email.lastIndexOf('@') && dot !== -1
    && dot < email.length - 1 && !/\s/.test(email);
}

export function isUrl(value: string): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

export function isDate(value: string | Date): boolean {
  if (value instanceof Date) {
    return !isNaN(value.getTime());
  }
  if (typeof value !== 'string') {
    return false;
  }
  const date = new Date(value);
  return !isNaN(date.getTime());
}

export const validators = {
  isEmail,
  isUrl,
  isDate
};
