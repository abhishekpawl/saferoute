import asyncio
from dataclasses import dataclass

from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.config import get_settings


class GoogleAuthConfigurationError(Exception):
    pass


class GoogleAuthVerificationError(Exception):
    pass


class GoogleAuthUnavailableError(Exception):
    pass


@dataclass(frozen=True)
class GoogleIdentity:
    subject: str
    email: str | None
    email_verified: bool
    name: str | None


def _verify_credential(credential: str) -> GoogleIdentity:
    settings = get_settings()
    client_id = (settings.google_client_id or "").strip()
    if not client_id:
        raise GoogleAuthConfigurationError

    try:
        # google-auth checks the signature, issuer, audience (client_id), and exp.
        claims = id_token.verify_oauth2_token(
            credential,
            google_requests.Request(),
            client_id,
        )
    except ValueError as exc:
        raise GoogleAuthVerificationError from exc
    except (TransportError, GoogleAuthError, OSError) as exc:
        raise GoogleAuthUnavailableError from exc

    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject.strip():
        raise GoogleAuthVerificationError

    raw_email = claims.get("email")
    email = raw_email.strip().lower() if isinstance(raw_email, str) and raw_email.strip() else None
    raw_email_verified = claims.get("email_verified")
    email_verified = raw_email_verified is True or (
        isinstance(raw_email_verified, str) and raw_email_verified.lower() == "true"
    )
    raw_name = claims.get("name")
    name = raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else None
    return GoogleIdentity(
        subject=subject.strip(),
        email=email,
        email_verified=email_verified,
        name=name,
    )


async def verify_google_credential(credential: str) -> GoogleIdentity:
    return await asyncio.to_thread(_verify_credential, credential)
