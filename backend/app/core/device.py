import re

from fastapi import Request


DEVICE_ID_HEADER = "x-device-id"
MAX_DEVICE_ID_LENGTH = 128
_DEVICE_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")


def normalize_device_id(raw: str | None) -> str | None:
    if not raw:
        return None
    value = raw.strip()
    if not value or not _DEVICE_ID_PATTERN.fullmatch(value):
        return None
    return value


def get_device_id(request: Request) -> str | None:
    return normalize_device_id(request.headers.get(DEVICE_ID_HEADER))
