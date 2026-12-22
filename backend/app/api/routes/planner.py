from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import Settings, get_settings
from app.core.ip import get_client_ip
from app.db.session import get_db_session
from app.deps import get_current_user, get_redis
from app.models import PlannerChat, PlannerMessage, User
from app.schemas.planner import (
    PlannerChatMessageIn,
    PlannerChatMessageOut,
    PlannerChatRequest,
    PlannerChatResponse,
    PlannerChatStateOut,
    PlannerChatSummaryOut,
    PlannerLimitsOut,
)
from app.services.planner_service import generate_planner_reply
from app.services.rate_limit_service import enforce_ip_rate_limit


router = APIRouter()


def _chat_limit_message(settings: Settings) -> str:
    chats = settings.planner_max_chats_per_user
    chat_label = "chat" if chats == 1 else "chats"
    return (
        "You've reached the planner chat limit for your account. "
        f"You can have {chats} saved {chat_label} for now — open a saved chat to continue. "
        "Your chat history is saved."
    )


def _followup_limit_message(settings: Settings) -> str:
    followups = settings.planner_max_followups_per_chat
    followup_label = "follow-up question" if followups == 1 else "follow-up questions"
    return (
        "You've reached the follow-up limit for this chat. "
        f"Each chat includes {followups} {followup_label} for now. "
        "Your conversation is saved and stays available."
    )


def _ip_chat_limit_message(settings: Settings) -> str:
    chats = settings.planner_max_chats_per_ip
    chat_label = "chat" if chats == 1 else "chats"
    return (
        f"New planner chats are temporarily limited to {chats} per network. "
        "Please open an existing chat or try again later."
    )


async def _get_user_chat(
    session: AsyncSession, user_id: str, chat_id: str | None = None
) -> PlannerChat | None:
    query = (
        select(PlannerChat)
        .where(PlannerChat.user_id == user_id)
        .options(selectinload(PlannerChat.messages))
    )
    if chat_id is not None:
        try:
            UUID(chat_id)
        except ValueError:
            return None
        query = query.where(PlannerChat.id == chat_id)
    else:
        query = query.order_by(PlannerChat.updated_at.desc())
    result = await session.execute(query.limit(1))
    return result.scalar_one_or_none()


def _truncate(text: str, limit: int) -> str:
    cleaned = " ".join(text.split())
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 3].rstrip() + "..."


def _to_summary(chat: PlannerChat) -> PlannerChatSummaryOut:
    rows = sorted(list(chat.messages), key=lambda item: item.position)
    first_user = next((item.content for item in rows if item.role == "user"), "")
    title_source = (chat.destination_context or first_user or "New trip plan").strip()
    last_message = rows[-1].content if rows else ""
    return PlannerChatSummaryOut(
        chat_id=chat.id,
        mode=str(chat.mode),
        destination_context=chat.destination_context,
        title=_truncate(title_source, 60),
        preview=_truncate(last_message, 120),
        message_count=len(rows),
        created_at=chat.created_at,
        updated_at=chat.updated_at,
    )


def _to_state(chat: PlannerChat, messages: list[PlannerMessage] | None = None) -> PlannerChatStateOut:
    settings = get_settings()
    rows = sorted(messages if messages is not None else list(chat.messages), key=lambda item: item.position)
    user_messages = sum(1 for item in rows if item.role == "user")
    follow_ups_used = max(0, user_messages - 1)
    follow_ups_limit = settings.planner_max_followups_per_chat
    return PlannerChatStateOut(
        chat_id=chat.id,
        mode=str(chat.mode),
        destination_context=chat.destination_context,
        messages=[PlannerChatMessageOut.model_validate(item) for item in rows],
        follow_ups_used=follow_ups_used,
        follow_ups_limit=follow_ups_limit,
        can_follow_up=user_messages > 0 and follow_ups_used < follow_ups_limit,
        created_at=chat.created_at,
        updated_at=chat.updated_at,
    )


@router.get("/chat", response_model=PlannerChatStateOut | None)
async def get_planner_chat(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> PlannerChatStateOut | None:
    chat = await _get_user_chat(session, current_user.id)
    if chat is None:
        return None
    return _to_state(chat)


@router.get("/limits", response_model=PlannerLimitsOut)
async def get_planner_limits(
    _current_user: User = Depends(get_current_user),
) -> PlannerLimitsOut:
    settings = get_settings()
    return PlannerLimitsOut(
        max_chats_per_user=settings.planner_max_chats_per_user,
        max_followups_per_chat=settings.planner_max_followups_per_chat,
    )


@router.get("/chats", response_model=list[PlannerChatSummaryOut])
async def list_planner_chats(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> list[PlannerChatSummaryOut]:
    result = await session.execute(
        select(PlannerChat)
        .where(PlannerChat.user_id == current_user.id)
        .options(selectinload(PlannerChat.messages))
        .order_by(PlannerChat.updated_at.desc())
    )
    return [_to_summary(chat) for chat in result.scalars().all()]


@router.get("/chats/{chat_id}", response_model=PlannerChatStateOut)
async def get_planner_chat_by_id(
    chat_id: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> PlannerChatStateOut:
    chat = await _get_user_chat(session, current_user.id, chat_id)
    if chat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chat not found.")
    return _to_state(chat)


@router.post("/chat", response_model=PlannerChatResponse)
async def planner_chat(
    payload: PlannerChatRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
    redis: Redis = Depends(get_redis),
) -> PlannerChatResponse:
    settings = get_settings()
    await enforce_ip_rate_limit(
        request,
        redis,
        scope="planner:chat",
        limit=settings.rate_limit_planner_per_ip,
        window_seconds=settings.rate_limit_planner_window_seconds,
        detail_prefix="You're making planner requests too quickly.",
    )
    client_ip = get_client_ip(request)
    stored_ip = None if client_ip == "unknown" else client_ip
    latest_user_message = next(
        (message.content.strip() for message in reversed(payload.messages) if message.role == "user"),
        "",
    )
    if not latest_user_message:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter a trip brief or follow-up question.",
        )

    if payload.new_chat:
        chat = None
    else:
        chat = await _get_user_chat(session, current_user.id, payload.chat_id)
        if chat is None and payload.chat_id is not None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chat not found.")

    if chat is None:
        chat_count_result = await session.execute(
            select(func.count()).select_from(PlannerChat).where(PlannerChat.user_id == current_user.id)
        )
        if chat_count_result.scalar_one() >= settings.planner_max_chats_per_user:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=_chat_limit_message(settings))

        if stored_ip is not None:
            ip_chat_count_result = await session.execute(
                select(func.count()).select_from(PlannerChat).where(PlannerChat.ip_address == stored_ip)
            )
            if ip_chat_count_result.scalar_one() >= settings.planner_max_chats_per_ip:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=_ip_chat_limit_message(settings),
                )

        chat = PlannerChat(
            user_id=current_user.id,
            mode=payload.mode,
            destination_context=payload.destination_context,
            ip_address=stored_ip,
        )
        session.add(chat)
        await session.flush()
        prior_messages: list[PlannerMessage] = []
        next_position = 0
    else:
        prior_messages = list(chat.messages)
        existing_user_messages = sum(1 for item in prior_messages if item.role == "user")
        follow_ups_used = max(0, existing_user_messages - 1)
        if existing_user_messages > 0 and follow_ups_used >= settings.planner_max_followups_per_chat:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=_followup_limit_message(settings),
            )
        next_position = max((item.position for item in prior_messages), default=-1) + 1

    user_row = PlannerMessage(
        chat_id=chat.id,
        position=next_position,
        role="user",
        content=latest_user_message,
        ip_address=stored_ip,
    )
    session.add(user_row)
    await session.flush()

    conversation = [*prior_messages, user_row]
    planner_payload = PlannerChatRequest(
        mode=str(chat.mode),
        destination_context=chat.destination_context,
        messages=[
            PlannerChatMessageIn(role=item.role, content=item.content)
            for item in conversation
        ],
    )
    reply = await generate_planner_reply(planner_payload)

    assistant_row = PlannerMessage(
        chat_id=chat.id,
        position=next_position + 1,
        role="assistant",
        content=reply.reply,
        ip_address=stored_ip,
    )
    session.add(assistant_row)
    chat.updated_at = datetime.now(UTC)
    await session.flush()

    all_messages = [*conversation, assistant_row]
    await session.commit()

    return PlannerChatResponse(
        mode=reply.mode,
        reply=reply.reply,
        model=reply.model,
        created_at=reply.created_at,
        fallback_used=reply.fallback_used,
        diagnostic=reply.diagnostic,
        chat=_to_state(chat, all_messages),
    )
