from pathlib import Path
from urllib.parse import quote_plus

from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field

class Settings(BaseSettings):
    PROJECT_NAME: str = "Standardized Code Execution API"
    API_V1_STR: str = "/api/v1"

    # PostgreSQL Database
    DB_HOST: str = Field(default="localhost", description="PostgreSQL host")
    DB_PORT: int = Field(default=5432, description="PostgreSQL port")
    DB_NAME: str = Field(default="coding_lab_db", description="PostgreSQL database name")
    DB_USER: str = Field(default="", description="PostgreSQL username")
    DB_PASSWORD: str = Field(default="", description="PostgreSQL password")
    DATABASE_URL: str = Field(default="", description="Optional full SQLAlchemy database URL override")

    # Authentication
    AUTH_SECRET_KEY: str = Field(default="", description="Secret key for signing auth tokens")
    AUTH_TOKEN_EXPIRE_MINUTES: int = Field(default=480, description="Auth token expiration in minutes")

    EXECUTIONS_PER_MINUTE: int = Field(
        default=20, description="How often one person can run code per minute"
    )

    # Supabase Storage (Study Materials)
    SUPABASE_URL: str = Field(default="", description="Supabase project URL")
    SUPABASE_SERVICE_ROLE_KEY: str = Field(
        default="", description="Supabase service role key (backend only)"
    )
    SUPABASE_STORAGE_BUCKET: str = Field(
        default="study-materials", description="Private Supabase Storage bucket name"
    )
    STUDY_MATERIAL_MAX_FILE_SIZE_BYTES: int = Field(
        default=10 * 1024 * 1024, description="Max study material file size in bytes (10MB)"
    )
    STUDY_MATERIAL_SIGNED_URL_EXPIRE_SEC: int = Field(
        default=300, description="Signed URL expiration time in seconds (5 minutes)"
    )
    
    # Resource Limits (Section 10)
    CPU_LIMIT: float = Field(default=1.0, description="CPU limit in cores")
    MEMORY_LIMIT: str = Field(default="256m", description="Memory limit (e.g. 256m)")
    MAX_COMPILATION_TIME_SEC: int = Field(default=20, description="Max compilation time in seconds")
    MAX_EXECUTION_TIME_SEC: int = Field(default=5, description="Max execution time in seconds")
    MAX_SOURCE_SIZE_BYTES: int = Field(default=100 * 1024, description="Max source code size in bytes (100KB)")
    MAX_STDIN_SIZE_BYTES: int = Field(default=100 * 1024, description="Max stdin size in bytes (100KB)")
    MAX_STDOUT_SIZE_BYTES: int = Field(default=1 * 1024 * 1024, description="Max stdout size in bytes (1MB)")
    MAX_PIDS: int = Field(default=64, description="Max process limit")

    # AI Hint Assistant
    HINT_PROVIDER: str = Field(
        default="ollama",
        description="Default hint provider: ollama | gemini | groq",
    )
    OLLAMA_BASE_URL: str = Field(
        default="http://localhost:11434",
        description="Base URL for the Ollama server",
    )
    OLLAMA_MODEL: str = Field(
        default="",
        description="Ollama model name for hint generation (set in .env)",
    )
    OLLAMA_TIMEOUT_SEC: int = Field(
        default=60,
        description="Request timeout in seconds for Ollama hint generation",
    )

    # Automatic test case generation (separate Ollama server and model)
    TESTGEN_BASE_URL: str = Field(
        default="",
        description="Base URL for the Ollama server used by test case generation (set in .env)",
    )
    TESTGEN_MODEL: str = Field(
        default="",
        description="Ollama model name for test case generation (set in .env)",
    )
    TESTGEN_TIMEOUT_SEC: int = Field(
        default=300, description="Timeout in seconds for one test generation LLM request"
    )
    TESTGEN_SEED: int = Field(default=42, description="Fixed random seed for generated inputs")

    GEMINI_API_KEY: str = Field(default="", description="Google Gemini API key")
    GEMINI_MODEL: str = Field(default="gemini-3.8-flash", description="Gemini model name")
    GROQ_API_KEY: str = Field(default="", description="Groq API key for hint fallback")
    GROQ_MODEL: str = Field(default="llama-3.3-70b-versatile", description="Groq model name")

    @property
    def sqlalchemy_database_url(self) -> str:
        if self.DATABASE_URL:
            return self.DATABASE_URL
        user = quote_plus(self.DB_USER)
        password = quote_plus(self.DB_PASSWORD)
        return f"postgresql+psycopg://{user}:{password}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}"

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore"
    )

settings = Settings()
