from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class PlannerMode(str):
    SAFE = "SAFE"
    GENERAL = "GENERAL"


class PlannerChatMessageIn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(min_length=1, max_length=12000)


class PlannerChatRequest(BaseModel):
    mode: str = Field(pattern="^(SAFE|GENERAL)$")
    destination_context: str | None = Field(default=None, max_length=400)
    messages: list[PlannerChatMessageIn] = Field(min_length=1, max_length=30)
    new_chat: bool = False
    chat_id: str | None = None


class PlannerChatMessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    role: str
    content: str
    created_at: datetime


class PlannerChatStateOut(BaseModel):
    chat_id: str
    mode: str
    destination_context: str | None = None
    messages: list[PlannerChatMessageOut]
    follow_ups_used: int
    follow_ups_limit: int
    can_follow_up: bool
    created_at: datetime
    updated_at: datetime


class PlannerChatSummaryOut(BaseModel):
    chat_id: str
    mode: str
    destination_context: str | None = None
    title: str
    preview: str
    message_count: int
    created_at: datetime
    updated_at: datetime


class PlannerLimitsOut(BaseModel):
    max_chats_per_user: int
    max_followups_per_chat: int


class PlannerChatResponse(BaseModel):
    mode: str
    reply: str
    model: str
    created_at: datetime
    fallback_used: bool = False
    diagnostic: str | None = None
    chat: PlannerChatStateOut | None = None
