import logging
import time
from dataclasses import dataclass

from fastapi import HTTPException, Request, status
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.ip import get_client_ip


logger = logging.getLogger(__name__)

# Atomic fixed-window counter: increment, set the expiry on first use, and return
# both the current count and the remaining TTL for Retry-After headers.
_RATE_LIMIT_SCRIPT = """
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
"""


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    count: int
    limit: int
    remaining: int
    reset_at: int
    retry_after: int


async def consume_rate_limit(
    redis: Redis | None,
    *,
    scope: str,
    identifier: str,
    limit: int,
    window_seconds: int,
) -> RateLimitDecision | None:
    if redis is None or limit <= 0 or window_seconds <= 0:
        return None

    key = f"rate-limit:{scope}:{identifier}"
    try:
        count, ttl = await redis.eval(_RATE_LIMIT_SCRIPT, 1, key, window_seconds)
    except (RedisError, OSError) as exc:
        # Fail open so a Redis outage does not take the API offline.
        logger.warning("Rate limit check failed for scope %s: %s", scope, exc)
        return None

    count = int(count)
    ttl = int(ttl) if ttl is not None and int(ttl) > 0 else window_seconds
    return RateLimitDecision(
        allowed=count <= limit,
        count=count,
        limit=limit,
        remaining=max(0, limit - count),
        reset_at=int(time.time()) + ttl,
        retry_after=ttl,
    )


def rate_limit_headers(decision: RateLimitDecision) -> dict[str, str]:
    headers = {
        "X-RateLimit-Limit": str(decision.limit),
        "X-RateLimit-Remaining": str(decision.remaining),
        "X-RateLimit-Reset": str(decision.reset_at),
    }
    if not decision.allowed:
        headers["Retry-After"] = str(max(1, decision.retry_after))
    return headers


async def enforce_ip_rate_limit(
    request: Request,
    redis: Redis | None,
    *,
    scope: str,
    limit: int,
    window_seconds: int,
    detail_prefix: str,
) -> RateLimitDecision | None:
    client_ip = get_client_ip(request)
    decision = await consume_rate_limit(
        redis,
        scope=f"{scope}:ip",
        identifier=client_ip,
        limit=limit,
        window_seconds=window_seconds,
    )
    if decision is not None and not decision.allowed:
        retry_after = max(1, decision.retry_after)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"{detail_prefix} Please wait {retry_after} seconds and try again.",
            headers=rate_limit_headers(decision),
        )
    return decision
