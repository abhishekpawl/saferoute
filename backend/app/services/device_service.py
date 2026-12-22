from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import UserDevice


async def device_has_existing_user(session: AsyncSession, device_id: str) -> bool:
    result = await session.execute(
        select(func.count()).select_from(UserDevice).where(UserDevice.device_id == device_id)
    )
    return result.scalar_one() > 0


async def link_user_device(
    session: AsyncSession,
    *,
    device_id: str | None,
    user_id: str,
) -> bool:
    if not device_id:
        return False

    statement = (
        pg_insert(UserDevice)
        .values(device_id=device_id, user_id=user_id)
        .on_conflict_do_nothing(index_elements=["device_id", "user_id"])
        .returning(UserDevice.device_id)
    )
    result = await session.execute(statement)
    return result.scalar_one_or_none() is not None
