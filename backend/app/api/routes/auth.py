from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.device import get_device_id
from app.core.ip import get_client_ip
from app.core.security import create_access_token
from app.db.session import get_db_session
from app.deps import get_redis
from app.models import GuardianProfile, OAuthAccount, PlannerChat, RoleEnum, User
from app.schemas.auth import AuthSessionOut, GoogleAuthIn, OTPRequestIn, OTPRequestOut, OTPVerifyIn
from app.schemas.user import UserRead
from app.services.device_service import device_has_existing_user, link_user_device
from app.services.google_auth_service import (
    GoogleAuthConfigurationError,
    GoogleAuthUnavailableError,
    GoogleAuthVerificationError,
    GoogleIdentity,
    verify_google_credential,
)
from app.services.otp_service import create_otp, verify_otp
from app.services.rate_limit_service import enforce_ip_rate_limit


router = APIRouter()


def _signup_guard_message() -> str:
    return (
        "One account per device for now! SafeRoute is still in its very early days, "
        "so we're limiting new sign-ups to one account per device or network. "
        "Please sign in with the existing account, or try again later "
        "when we open the doors wider."
    )


def _client_ip_or_none(request: Request) -> str | None:
    client_ip = get_client_ip(request)
    return None if client_ip == "unknown" else client_ip


async def _ip_has_existing_user(session: AsyncSession, stored_ip: str) -> bool:
    user_count_result = await session.execute(
        select(func.count()).select_from(User).where(User.ip_address == stored_ip)
    )
    if user_count_result.scalar_one() > 0:
        return True
    # Legacy accounts created before users stored an IP are still detected
    # through any planner chat persisted from that address.
    chat_count_result = await session.execute(
        select(func.count()).select_from(PlannerChat).where(PlannerChat.ip_address == stored_ip)
    )
    return chat_count_result.scalar_one() > 0


async def _signup_guard_blocks(
    session: AsyncSession,
    *,
    stored_ip: str | None,
    device_id: str | None,
) -> bool:
    settings = get_settings()
    if (
        settings.signup_one_user_per_ip
        and stored_ip is not None
        and await _ip_has_existing_user(session, stored_ip)
    ):
        return True
    if (
        settings.signup_one_user_per_device
        and device_id is not None
        and await device_has_existing_user(session, device_id)
    ):
        return True
    return False


async def _enforce_signup_guard(
    request: Request,
    session: AsyncSession,
    normalized_phone: str,
) -> User | None:
    existing_user = await _find_user_by_phone(session, normalized_phone)
    if existing_user is not None:
        return existing_user

    stored_ip = _client_ip_or_none(request)
    device_id = get_device_id(request)
    if await _signup_guard_blocks(session, stored_ip=stored_ip, device_id=device_id):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_signup_guard_message(),
        )
    return None


async def _find_user_by_phone(session: AsyncSession, normalized_phone: str) -> User | None:
    result = await session.execute(select(User).where(User.phone == normalized_phone))
    user = result.scalar_one_or_none()
    if user is not None:
        return user

    # Legacy rows may have been stored before normalization (e.g. "+91 98765 43210").
    digits = normalized_phone.lstrip("+")
    digits_expr = func.regexp_replace(User.phone, r"[^0-9]", "", "g")
    result = await session.execute(select(User).where(digits_expr == digits))
    return result.scalars().first()


@router.post("/request-otp", response_model=OTPRequestOut)
async def request_otp(
    payload: OTPRequestIn,
    request: Request,
    redis: Redis = Depends(get_redis),
    session: AsyncSession = Depends(get_db_session),
) -> OTPRequestOut:
    settings = get_settings()
    await enforce_ip_rate_limit(
        request,
        redis,
        scope="auth:request_otp",
        limit=settings.rate_limit_otp_request_per_ip,
        window_seconds=settings.rate_limit_auth_window_seconds,
        detail_prefix="Too many OTP requests from this address.",
    )
    existing_user = await _enforce_signup_guard(request, session, payload.phone)
    if existing_user is not None:
        stored_ip = _client_ip_or_none(request)
        device_id = get_device_id(request)
        ip_changed = stored_ip is not None and existing_user.ip_address != stored_ip
        if ip_changed:
            existing_user.ip_address = stored_ip
        linked = await link_user_device(session, device_id=device_id, user_id=existing_user.id)
        if ip_changed or linked:
            await session.commit()
    code = await create_otp(redis, payload.phone)
    return OTPRequestOut(
        message="OTP generated successfully",
        expires_in_seconds=settings.otp_expiry_seconds,
        dev_otp=code if settings.is_development else None,
    )


@router.post("/verify-otp", response_model=AuthSessionOut)
async def verify_otp_route(
    payload: OTPVerifyIn,
    request: Request,
    redis: Redis = Depends(get_redis),
    session: AsyncSession = Depends(get_db_session),
) -> AuthSessionOut:
    settings = get_settings()
    await enforce_ip_rate_limit(
        request,
        redis,
        scope="auth:verify_otp",
        limit=settings.rate_limit_otp_verify_per_ip,
        window_seconds=settings.rate_limit_auth_window_seconds,
        detail_prefix="Too many OTP verification attempts from this address.",
    )
    is_valid = await verify_otp(redis, payload.phone, payload.otp)
    if not is_valid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid OTP")

    stored_ip = _client_ip_or_none(request)
    device_id = get_device_id(request)
    user = await _find_user_by_phone(session, payload.phone)

    if user is None:
        if await _signup_guard_blocks(session, stored_ip=stored_ip, device_id=device_id):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=_signup_guard_message(),
            )
        user = User(
            phone=payload.phone,
            name=payload.name or "New user",
            role=payload.role,
            is_verified=payload.role != RoleEnum.GUARDIAN,
            ip_address=stored_ip,
        )
        session.add(user)
        try:
            await session.flush()
        except IntegrityError:
            # Another request created the same phone concurrently; reuse that account.
            await session.rollback()
            user = await _find_user_by_phone(session, payload.phone)
            if user is None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Could not create account for this phone number.",
                ) from None
            linked = await link_user_device(session, device_id=device_id, user_id=user.id)
            if linked:
                await session.commit()
                await session.refresh(user)
        else:
            if payload.role == RoleEnum.GUARDIAN:
                session.add(GuardianProfile(user_id=user.id, is_active=True))
            await link_user_device(session, device_id=device_id, user_id=user.id)
            await session.commit()
            await session.refresh(user)
    else:
        phone_changed = user.phone != payload.phone
        ip_changed = stored_ip is not None and user.ip_address != stored_ip
        if phone_changed:
            # Normalize the stored phone so the unique constraint guards future logins.
            user.phone = payload.phone
        if ip_changed:
            # Backfill/refresh legacy accounts so the per-IP signup rule can see them.
            user.ip_address = stored_ip
        linked = await link_user_device(session, device_id=device_id, user_id=user.id)
        if phone_changed or ip_changed or linked:
            try:
                await session.commit()
                await session.refresh(user)
            except IntegrityError:
                await session.rollback()
                if phone_changed:
                    result = await session.execute(select(User).where(User.phone == payload.phone))
                    user = result.scalar_one()
                if stored_ip is not None and user.ip_address != stored_ip:
                    user.ip_address = stored_ip
                await link_user_device(session, device_id=device_id, user_id=user.id)
                await session.commit()
                await session.refresh(user)

    token = create_access_token(
        user.id,
        expires_delta=timedelta(minutes=settings.access_token_expire_minutes),
    )
    return AuthSessionOut(access_token=token, user=UserRead.model_validate(user))


async def _find_google_account(session: AsyncSession, subject: str) -> OAuthAccount | None:
    result = await session.execute(
        select(OAuthAccount).where(
            OAuthAccount.provider == "google",
            OAuthAccount.provider_subject == subject,
        )
    )
    return result.scalar_one_or_none()


async def _find_user_by_email(session: AsyncSession, email: str) -> User | None:
    result = await session.execute(select(User).where(User.email == email))
    return result.scalar_one_or_none()


def _google_display_name(identity: GoogleIdentity) -> str:
    if identity.name:
        return identity.name[:120]
    if identity.email and "@" in identity.email:
        local_part = identity.email.split("@", 1)[0].strip()
        if local_part:
            return local_part[:120]
    return "Google user"


@router.post("/google", response_model=AuthSessionOut)
async def google_auth_route(
    payload: GoogleAuthIn,
    request: Request,
    redis: Redis = Depends(get_redis),
    session: AsyncSession = Depends(get_db_session),
) -> AuthSessionOut:
    settings = get_settings()
    await enforce_ip_rate_limit(
        request,
        redis,
        scope="auth:google",
        limit=settings.rate_limit_google_auth_per_ip,
        window_seconds=settings.rate_limit_auth_window_seconds,
        detail_prefix="Too many Google sign-in attempts from this address.",
    )
    try:
        identity = await verify_google_credential(payload.credential)
    except GoogleAuthConfigurationError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is not available right now.",
        ) from None
    except GoogleAuthVerificationError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not verify your Google sign-in. Please try again.",
        ) from None
    except GoogleAuthUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is not available right now.",
        ) from None

    stored_ip = _client_ip_or_none(request)
    device_id = get_device_id(request)
    verified_email = identity.email if identity.email_verified else None

    account = await _find_google_account(session, identity.subject)
    user = await session.get(User, account.user_id) if account is not None else None

    if user is None:
        if verified_email:
            user = await _find_user_by_email(session, verified_email)
        if user is None:
            if await _signup_guard_blocks(session, stored_ip=stored_ip, device_id=device_id):
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=_signup_guard_message(),
                )
            user = User(
                phone=None,
                email=verified_email,
                name=_google_display_name(identity),
                role=payload.role,
                is_verified=payload.role != RoleEnum.GUARDIAN,
                ip_address=stored_ip,
            )
            session.add(user)
            try:
                await session.flush()
            except IntegrityError:
                await session.rollback()
                account = await _find_google_account(session, identity.subject)
                user = await session.get(User, account.user_id) if account is not None else None
                if user is None and verified_email:
                    user = await _find_user_by_email(session, verified_email)
                if user is None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Could not sign in with this Google account. Please try again.",
                    ) from None
            else:
                if payload.role == RoleEnum.GUARDIAN:
                    session.add(GuardianProfile(user_id=user.id, is_active=True))

        if account is None:
            account = await _find_google_account(session, identity.subject)
        if account is None:
            account = OAuthAccount(
                provider="google",
                provider_subject=identity.subject,
                user_id=user.id,
                email=identity.email,
            )
            session.add(account)

    if account is not None and identity.email and account.email != identity.email:
        account.email = identity.email
    if stored_ip is not None and user.ip_address != stored_ip:
        user.ip_address = stored_ip
    await link_user_device(session, device_id=device_id, user_id=user.id)

    try:
        await session.commit()
        await session.refresh(user)
    except IntegrityError:
        await session.rollback()
        account = await _find_google_account(session, identity.subject)
        user = await session.get(User, account.user_id) if account is not None else None
        if user is None and verified_email:
            user = await _find_user_by_email(session, verified_email)
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Could not sign in with this Google account. Please try again.",
            ) from None
        if account is None:
            session.add(
                OAuthAccount(
                    provider="google",
                    provider_subject=identity.subject,
                    user_id=user.id,
                    email=identity.email,
                )
            )
        if stored_ip is not None and user.ip_address != stored_ip:
            user.ip_address = stored_ip
        await link_user_device(session, device_id=device_id, user_id=user.id)
        await session.commit()
        await session.refresh(user)

    token = create_access_token(
        user.id,
        expires_delta=timedelta(minutes=settings.access_token_expire_minutes),
    )
    return AuthSessionOut(access_token=token, user=UserRead.model_validate(user))
