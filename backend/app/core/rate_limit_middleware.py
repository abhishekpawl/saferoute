from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.config import get_settings
from app.core.ip import get_client_ip
from app.services.rate_limit_service import consume_rate_limit, rate_limit_headers


class IPRateLimitMiddleware(BaseHTTPMiddleware):
    """Apply a broad per-IP request limit across the versioned API."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        settings = get_settings()
        if not settings.rate_limit_enabled or request.method == "OPTIONS":
            return await call_next(request)

        prefix = settings.api_v1_prefix.rstrip("/")
        path = request.url.path
        health_path = f"{prefix}/health"
        if not path.startswith(prefix) or path.rstrip("/") == health_path:
            return await call_next(request)

        redis = getattr(request.app.state, "redis", None)
        client_ip = get_client_ip(request)
        decision = await consume_rate_limit(
            redis,
            scope="global:ip",
            identifier=client_ip,
            limit=settings.rate_limit_requests_per_ip,
            window_seconds=settings.rate_limit_window_seconds,
        )

        headers = rate_limit_headers(decision) if decision is not None else {}
        if decision is not None and not decision.allowed:
            retry_after = max(1, decision.retry_after)
            return JSONResponse(
                status_code=429,
                content={
                    "detail": (
                        "Too many requests from this IP address. "
                        f"Please wait {retry_after} seconds and try again."
                    )
                },
                headers=headers,
            )

        response = await call_next(request)
        for name, value in headers.items():
            response.headers.setdefault(name, value)
        return response
