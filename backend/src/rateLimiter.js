const defaultKey = (req) => req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown';

export function createRateLimiter({
  windowMs,
  max,
  now = () => Date.now(),
  keyGenerator = defaultKey,
  message = 'Too many requests. Please try again later.'
}) {
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('Rate-limit window must be positive.');
  if (!Number.isInteger(max) || max <= 0) throw new Error('Rate-limit maximum must be a positive integer.');

  const buckets = new Map();

  return function rateLimiter(req, res, next) {
    const timestamp = now();
    const key = String(keyGenerator(req) || 'unknown');
    const current = buckets.get(key);
    const bucket = !current || timestamp - current.startedAt >= windowMs
      ? { startedAt: timestamp, count: 0 }
      : current;

    bucket.count += 1;
    buckets.set(key, bucket);

    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    res.set('RateLimit-Reset', String(Math.ceil((bucket.startedAt + windowMs) / 1000)));

    if (bucket.count > max) return res.status(429).json({ error: message });
    next();
  };
}

export const defaultRateLimitConfig = Object.freeze({
  login: { windowMs: 60_000, max: 10 },
  register: { windowMs: 15 * 60_000, max: 5 },
  verifyEmail: { windowMs: 15 * 60_000, max: 10 },
  resendVerification: { windowMs: 15 * 60_000, max: 5 },
  forgotPassword: { windowMs: 15 * 60_000, max: 5 },
  resetPassword: { windowMs: 15 * 60_000, max: 10 },
  adminInvite: { windowMs: 15 * 60_000, max: 10 }
});
