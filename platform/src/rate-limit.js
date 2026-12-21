const minuteBuckets = new Map();

function startOfDay() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function startOfMinute() {
  const now = new Date();
  now.setUTCSeconds(0, 0);
  return now;
}

function bucketFor(key) {
  const now = Date.now();
  let bucket = minuteBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= 60_000) {
    bucket = {startedAt: now, count: 0};
    minuteBuckets.set(key, bucket);
  }
  return bucket;
}

export async function enforceLimits(db, identity, plannedTokens, res) {
  const keyLimit = identity.apiKey;
  const account = identity.account;
  const rpm = keyLimit?.requests_per_minute ?? account.requests_per_minute;
  const rpd = keyLimit?.requests_per_day ?? account.requests_per_day;
  const tpd = keyLimit?.tokens_per_day ?? account.tokens_per_day;
  const bucket = bucketFor(`${account.id}:${keyLimit?.id || 'account'}`);
  const remainingMinute = Math.max(0, rpm - bucket.count);
  res.setHeader('RateLimit-Limit', String(rpm));
  res.setHeader('RateLimit-Remaining', String(remainingMinute));
  res.setHeader('RateLimit-Reset', '60');
  if (bucket.count >= rpm) {
    res.setHeader('Retry-After', '60');
    return {ok: false, code: 'rate_limit_exceeded', message: 'Requests per minute limit exceeded.'};
  }

  const dayStart = startOfDay();
  const minuteStart = startOfMinute();
  const args = keyLimit ? [keyLimit.id, minuteStart] : [account.id, minuteStart];
  const column = keyLimit ? 'api_key_id' : 'account_id';
  const [[day]] = await db.query(
    `SELECT COUNT(*) AS requests, COALESCE(SUM(total_tokens), 0) AS tokens FROM usage_events WHERE ${column} = ? AND request_at >= ?`,
    keyLimit ? [keyLimit.id, dayStart] : [account.id, dayStart],
  );
  if (Number(day.requests) >= rpd) return {ok: false, code: 'daily_request_limit_exceeded', message: 'Requests per day limit exceeded.'};
  if (Number(day.tokens) + plannedTokens > tpd) return {ok: false, code: 'daily_token_limit_exceeded', message: 'Token usage per day limit exceeded.'};
  bucket.count += 1;
  return {ok: true};
}

export function resetRateLimitState() {
  minuteBuckets.clear();
}
