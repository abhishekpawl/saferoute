from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.ip import get_client_ip
from app.core.security import create_access_token
from app.db.session import get_db_session
from app.deps import get_redis
from app.models import GuardianProfile, PlannerChat, RoleEnum, User
from app.schemas.auth import AuthSessionOut, OTPRequestIn, OTPRequestOut, OTPVerifyIn
from app.schemas.user import UserRead
from app.services.otp_service import create_otp, verify_otp
from app.services.rate_limit_service import enforce_ip_rate_limit


router = APIRouter()


def _one_user_per_ip_message() -> str:
    return (
        "One account per connection for now! SafeRoute is still in its very early days, "
        "so we're limiting new sign-ups to one user per IP address. "
        "Please sign in with the existing account from this network, or try again later "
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


async def _enforce_one_user_per_ip(
    request: Request,
    session: AsyncSession,
    normalized_phone: str,
) -> None:
    settings = get_settings()
    if not settings.signup_one_user_per_ip:
        return
    stored_ip = _client_ip_or_none(request)
    if stored_ip is None:
        return
    existing_user = await _find_user_by_phone(session, normalized_phone)
    if existing_user is not None:
        return
    if await _ip_has_existing_user(session, stored_ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_one_user_per_ip_message(),
        )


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
    await _enforce_one_user_per_ip(request, session, payload.phone)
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
    user = await _find_user_by_phone(session, payload.phone)

    if user is None:
        if settings.signup_one_user_per_ip and stored_ip is not None:
            if await _ip_has_existing_user(session, stored_ip):
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=_one_user_per_ip_message(),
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
        else:
            if payload.role == RoleEnum.GUARDIAN:
                session.add(GuardianProfile(user_id=user.id, is_active=True))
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
        if phone_changed or ip_changed:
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
                    await session.commit()
                    await session.refresh(user)

    token = create_access_token(
        user.id,
        expires_delta=timedelta(minutes=settings.access_token_expire_minutes),
    )
    return AuthSessionOut(access_token=token, user=UserRead.model_validate(user))
