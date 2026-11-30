import { timingSafeEqual } from './crypto.ts';
import { env } from './env.ts';

export function cronAuthorized(request: Request): boolean {
  const secret = env('CRON_SECRET');
  if (!secret) {
    return false;
  }
  const apiKeyMatches = timingSafeEqual(secret, request.headers.get('apikey') ?? '');
  const cronHeaderMatches = timingSafeEqual(secret, request.headers.get('x-cron-secret') ?? '');
  return apiKeyMatches || cronHeaderMatches;
}
