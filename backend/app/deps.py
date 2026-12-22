from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.device import get_device_id
from app.core.ip import get_client_ip
from app.core.security import decode_access_token
from app.db.session import get_db_session
from app.models import User
from app.services.device_service import link_user_device


oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/verify-otp")


async def get_redis(request: Request) -> Redis:
    return request.app.state.redis


async def get_current_user(
    request: Request,
    token: str = Depends(oauth2_scheme),
    session: AsyncSession = Depends(get_db_session),
) -> User:
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
    )
    try:
        payload = decode_access_token(token)
        user_id = payload.get("sub")
        if not user_id:
            raise credentials_error
    except JWTError as exc:
        raise credentials_error from exc

    result = await session.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None:
        raise credentials_error

    # Keep the account's latest IP/device fresh so the signup guard also sees
    # legacy accounts that never signed in again after these checks existed.
    current_ip = get_client_ip(request)
    ip_changed = current_ip != "unknown" and user.ip_address != current_ip
    if ip_changed:
        user.ip_address = current_ip
    device_id = get_device_id(request)
    linked = await link_user_device(session, device_id=device_id, user_id=user.id)
    if ip_changed or linked:
        await session.commit()
    return user

