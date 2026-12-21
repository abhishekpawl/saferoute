import re

_PHONE_SEPARATORS = re.compile(r"[^0-9]")


def normalize_phone(phone: str) -> str:
    """Canonicalize a phone number to an optional leading '+' plus digits only."""
    trimmed = phone.strip()
    digits = _PHONE_SEPARATORS.sub("", trimmed)
    if trimmed.startswith("+"):
        return f"+{digits}"
    return digits
