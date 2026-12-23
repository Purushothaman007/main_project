from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict


class StudyMaterialResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    week_id: int
    uploaded_by: int
    uploader_name: str | None = None
    title: str
    description: str | None
    file_name: str
    file_type: str
    file_size: int
    created_at: datetime


class StudyMaterialAccessResponse(BaseModel):
    id: int
    title: str
    file_name: str
    file_type: str
    file_size: int
    url: str
    expires_in: int
    mode: Literal["preview", "download"]
