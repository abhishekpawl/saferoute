from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = Field(default="SafeRoute API", alias="APP_NAME")
    api_v1_prefix: str = "/api/v1"
    environment: str = Field(default="development", alias="ENVIRONMENT")
    secret_key: str = Field(default="change-me", alias="SECRET_KEY")
    access_token_expire_minutes: int = Field(default=1440, alias="ACCESS_TOKEN_EXPIRE_MINUTES")
    database_url: str = Field(
        default="postgresql+asyncpg://postgres:postgres@localhost:5432/saferoute",
        alias="DATABASE_URL",
    )
    redis_url: str = Field(default="redis://localhost:6379/0", alias="REDIS_URL")
    cors_origins_raw: str = Field(
        default="http://localhost:19006,http://localhost:8081,http://localhost:3000",
        alias="CORS_ORIGINS",
    )
    # Must be explicitly configured via env; unset generates random OTPs.
    default_otp_code: str | None = Field(default=None, alias="DEFAULT_OTP_CODE")
    google_client_id: str | None = Field(default=None, alias="GOOGLE_CLIENT_ID")
    otp_expiry_seconds: int = Field(default=300, alias="OTP_EXPIRY_SECONDS")
    guardian_discovery_radius_km: float = Field(default=10.0, alias="GUARDIAN_DISCOVERY_RADIUS_KM")
    openai_api_key: str | None = Field(default=None, alias="OPENAI_API_KEY")
    openai_model: str = Field(default="gpt-6.1-terra", alias="OPENAI_MODEL")
    planner_max_chats_per_user: int = Field(default=1, ge=1, alias="PLANNER_MAX_CHATS_PER_USER")
    planner_max_chats_per_ip: int = Field(default=3, ge=1, alias="PLANNER_MAX_CHATS_PER_IP")
    planner_max_followups_per_chat: int = Field(default=1, ge=0, alias="PLANNER_MAX_FOLLOWUPS_PER_CHAT")
    signup_one_user_per_ip: bool = Field(default=True, alias="SIGNUP_ONE_USER_PER_IP")
    signup_one_user_per_device: bool = Field(default=True, alias="SIGNUP_ONE_USER_PER_DEVICE")
    rate_limit_enabled: bool = Field(default=True, alias="RATE_LIMIT_ENABLED")
    trust_proxy_headers: bool = Field(default=True, alias="TRUST_PROXY_HEADERS")
    rate_limit_requests_per_ip: int = Field(default=120, ge=1, alias="RATE_LIMIT_REQUESTS_PER_IP")
    rate_limit_window_seconds: int = Field(default=60, ge=1, alias="RATE_LIMIT_WINDOW_SECONDS")
    rate_limit_otp_request_per_ip: int = Field(default=5, ge=1, alias="RATE_LIMIT_OTP_REQUEST_PER_IP")
    rate_limit_otp_verify_per_ip: int = Field(default=10, ge=1, alias="RATE_LIMIT_OTP_VERIFY_PER_IP")
    rate_limit_google_auth_per_ip: int = Field(default=20, ge=1, alias="RATE_LIMIT_GOOGLE_AUTH_PER_IP")
    rate_limit_auth_window_seconds: int = Field(default=600, ge=1, alias="RATE_LIMIT_AUTH_WINDOW_SECONDS")
    rate_limit_planner_per_ip: int = Field(default=10, ge=1, alias="RATE_LIMIT_PLANNER_PER_IP")
    rate_limit_planner_window_seconds: int = Field(default=600, ge=1, alias="RATE_LIMIT_PLANNER_WINDOW_SECONDS")
    rate_limit_ticket_search_per_ip: int = Field(
        default=20, ge=1, alias="RATE_LIMIT_TICKET_SEARCH_PER_IP"
    )
    rate_limit_ticket_search_window_seconds: int = Field(
        default=600, ge=1, alias="RATE_LIMIT_TICKET_SEARCH_WINDOW_SECONDS"
    )
    rate_limit_train_search_per_ip: int = Field(
        default=20, ge=1, alias="RATE_LIMIT_TRAIN_SEARCH_PER_IP"
    )
    rate_limit_train_search_window_seconds: int = Field(
        default=600, ge=1, alias="RATE_LIMIT_TRAIN_SEARCH_WINDOW_SECONDS"
    )
    fast_flights_enabled: bool = Field(default=True, alias="FAST_FLIGHTS_ENABLED")
    fast_flights_timeout_seconds: float = Field(
        default=25.0, ge=1, le=60, alias="FAST_FLIGHTS_TIMEOUT_SECONDS"
    )
    fast_flights_cache_seconds: int = Field(
        default=300, ge=0, le=3600, alias="FAST_FLIGHTS_CACHE_SECONDS"
    )
    fast_flights_currency: str = Field(default="INR", alias="FAST_FLIGHTS_CURRENCY")
    fast_flights_language: str = Field(default="en-US", alias="FAST_FLIGHTS_LANGUAGE")
    fast_flights_max_results: int = Field(
        default=20, ge=1, le=50, alias="FAST_FLIGHTS_MAX_RESULTS"
    )
    fast_flights_proxy: str | None = Field(default=None, alias="FAST_FLIGHTS_PROXY")
    fast_flights_fallback_urls_raw: str = Field(
        default="", alias="FAST_FLIGHTS_FALLBACK_URLS"
    )
    fast_flights_reader_enabled: bool = Field(default=True, alias="FAST_FLIGHTS_READER_ENABLED")
    fast_flights_reader_url: str = Field(default="", alias="FAST_FLIGHTS_READER_URL")
    fast_flights_reader_api_key: str | None = Field(
        default=None, alias="FAST_FLIGHTS_READER_API_KEY"
    )
    fast_flights_reader_timeout_seconds: float = Field(
        default=15.0, ge=1, le=30, alias="FAST_FLIGHTS_READER_TIMEOUT_SECONDS"
    )
    fast_flights_reader_target_urls_raw: str = Field(
        default=(
            "https://www.google.co.in/travel/flights/search,"
            "https://www.google.com/travel/flights/search,"
            "https://www.google.co.in/travel/flights,"
            "https://www.google.com/travel/flights"
        ),
        alias="FAST_FLIGHTS_READER_TARGET_URLS",
    )
    train_lookup_enabled: bool = Field(default=True, alias="TRAIN_LOOKUP_ENABLED")
    train_lookup_base_url: str = Field(
        default="https://enquiry.indianrail.gov.in/crisns/AppServAnd",
        alias="TRAIN_LOOKUP_BASE_URL",
    )
    train_lookup_proxy: str | None = Field(default=None, alias="TRAIN_LOOKUP_PROXY")
    train_stations_data_path: str = Field(default="", alias="TRAIN_STATIONS_DATA_PATH")
    train_timetable_data_path: str = Field(default="", alias="TRAIN_TIMETABLE_DATA_PATH")
    train_lookup_timeout_seconds: float = Field(
        default=10.0, ge=3, le=90, alias="TRAIN_LOOKUP_TIMEOUT_SECONDS"
    )
    train_lookup_retries: int = Field(
        default=1, ge=0, le=3, alias="TRAIN_LOOKUP_RETRIES"
    )
    train_lookup_cooldown_seconds: int = Field(
        default=300, ge=0, le=3600, alias="TRAIN_LOOKUP_COOLDOWN_SECONDS"
    )
    train_timetable_fallback_enabled: bool = Field(
        default=True, alias="TRAIN_TIMETABLE_FALLBACK_ENABLED"
    )
    train_lookup_cache_seconds: int = Field(
        default=300, ge=0, le=3600, alias="TRAIN_LOOKUP_CACHE_SECONDS"
    )
    train_lookup_cache_max_entries: int = Field(
        default=64, ge=1, le=1000, alias="TRAIN_LOOKUP_CACHE_MAX_ENTRIES"
    )
    train_lookup_max_results: int = Field(
        default=30, ge=1, le=100, alias="TRAIN_LOOKUP_MAX_RESULTS"
    )

    @property
    def fast_flights_fallback_urls(self) -> list[str]:
        return [
            url.strip()
            for url in self.fast_flights_fallback_urls_raw.split(",")
            if url.strip()
        ]

    @property
    def fast_flights_reader_target_urls(self) -> list[str]:
        urls = [
            url.strip()
            for url in self.fast_flights_reader_target_urls_raw.split(",")
            if url.strip()
        ]
        return urls or ["https://www.google.com/travel/flights"]

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins_raw.split(",") if origin.strip()]

    @property
    def is_development(self) -> bool:
        return self.environment.lower() == "development"


@lru_cache
def get_settings() -> Settings:
    return Settings()
