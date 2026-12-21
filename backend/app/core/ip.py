from fastapi import Request

from app.core.config import get_settings


MAX_IP_LENGTH = 45


def normalize_ip(raw: str | None) -> str | None:
    if not raw:
        return None
    value = raw.split(",", 1)[0].strip()
    if not value:
        return None
    if value.startswith("[") and "]" in value:
        value = value[1 : value.index("]")]
    elif value.count(":") == 1 and "." in value:
        # Strip an IPv4 port (e.g. "203.0.113.10:54321").
        value = value.rsplit(":", 1)[0]
    value = value.strip()
    return value[:MAX_IP_LENGTH] or None


def get_client_ip(request: Request) -> str:
    settings = get_settings()
    if settings.trust_proxy_headers:
        forwarded_ip = normalize_ip(request.headers.get("x-forwarded-for"))
        if forwarded_ip:
            return forwarded_ip
        real_ip = normalize_ip(request.headers.get("x-real-ip"))
        if real_ip:
            return real_ip

    if request.client and request.client.host:
        direct_ip = normalize_ip(request.client.host)
        if direct_ip:
            return direct_ip
    return "unknown"
