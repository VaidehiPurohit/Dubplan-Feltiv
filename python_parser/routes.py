from fastapi import APIRouter
from pydantic import BaseModel
from typing import Optional

from parser_service import parse_script

router = APIRouter()

class ParseRequest(BaseModel):
    path: str
    projectId: Optional[int] = None
    provider: Optional[str] = None

@router.post("/parse")
async def parse(request: ParseRequest):
    return await parse_script(request)