import { createHash } from 'node:crypto';
import { ApiError } from './http';

// Non-credential identifier so tabs can coordinate only within this login.
export function sessionId(token: string) {
  return createHash('sha256').update('horte:tab:' + token).digest('hex').slice(0, 32);
}

export function sessionHeaders(res: Response, token: string, expiresAt: number) {
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) throw new ApiError('Your session has expired. Sign in again.', 401);
  res.headers.set('X-Horte-Session', sessionId(token));
  res.headers.set('X-Horte-Remaining-Ms', String(remaining));
  return res;
}
