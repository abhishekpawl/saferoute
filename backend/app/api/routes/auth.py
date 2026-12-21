from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import create_access_token
from app.db.session import get_db_session
from app.deps import get_redis
from app.models import GuardianProfile, RoleEnum, User
from app.schemas.auth import AuthSessionOut, OTPRequestIn, OTPRequestOut, OTPVerifyIn
from app.schemas.user import UserRead
from app.services.otp_service import create_otp, verify_otp
from app.services.rate_limit_service import enforce_ip_rate_limit


router = APIRouter()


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
) -> OTPRequestOut:
    settings = get_settings()
    await enforce_ip_rate_limit(
        request,
        redis,
        scope="auth:request_otp",
        limit=settings.rate_limit_otp_request_per_ip,
        window_seconds=settings.rate_limit_auth_window_seconds,
        detail_prefix="Too many OTP requests from this IP address.",
    )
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
        detail_prefix="Too many OTP verification attempts from this IP address.",
    )
    is_valid = await verify_otp(redis, payload.phone, payload.otp)
    if not is_valid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid OTP")

    user = await _find_user_by_phone(session, payload.phone)

    if user is None:
        user = User(
            phone=payload.phone,
            name=payload.name or "New user",
            role=payload.role,
            is_verified=payload.role != RoleEnum.GUARDIAN,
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
    elif user.phone != payload.phone:
        # Normalize the stored phone so the unique constraint guards future logins.
        user.phone = payload.phone
        try:
            await session.commit()
            await session.refresh(user)
        except IntegrityError:
            await session.rollback()
            result = await session.execute(select(User).where(User.phone == payload.phone))
            user = result.scalar_one()

    token = create_access_token(
        user.id,
        expires_delta=timedelta(minutes=settings.access_token_expire_minutes),
    )
    return AuthSessionOut(access_token=token, user=UserRead.model_validate(user))
