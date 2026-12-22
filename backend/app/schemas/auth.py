from pydantic import BaseModel, Field, field_validator

from app.core.phone import normalize_phone
from app.models import RoleEnum
from app.schemas.user import UserRead


def _validate_phone(value: str) -> str:
    normalized = normalize_phone(value)
    digits = normalized.lstrip("+")
    if len(digits) < 8:
        raise ValueError("Phone number must contain at least 8 digits")
    if len(normalized) > 20:
        raise ValueError("Phone number is too long")
    return normalized


class OTPRequestIn(BaseModel):
    phone: str = Field(min_length=1, max_length=32)
    name: str | None = Field(default=None, max_length=120)
    role: RoleEnum = RoleEnum.TRAVELER

    @field_validator("phone")
    @classmethod
    def normalize_phone_field(cls, value: str) -> str:
        return _validate_phone(value)


class OTPRequestOut(BaseModel):
    message: str
    expires_in_seconds: int
    dev_otp: str | None = None


class OTPVerifyIn(BaseModel):
    phone: str = Field(min_length=1, max_length=32)
    otp: str = Field(min_length=4, max_length=8)
    name: str | None = Field(default=None, max_length=120)
    role: RoleEnum = RoleEnum.TRAVELER

    @field_validator("phone")
    @classmethod
    def normalize_phone_field(cls, value: str) -> str:
        return _validate_phone(value)


class AuthSessionOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserRead


class GoogleAuthIn(BaseModel):
    credential: str = Field(min_length=20, max_length=8192)
    role: RoleEnum = RoleEnum.TRAVELER
