from fastapi import FastAPI
from routes import router
import os

import os
from dotenv import load_dotenv

load_dotenv(override=True)

print("ENV FILE LOADED")
print("GEMINI_API_KEY =", os.getenv("GEMINI_API_KEY"))
app = FastAPI(
    title="Agentic Script Parsing Service",
    description="Python FastAPI service for parsing dubbing scripts.",
    version="1.0.0"
)

app.include_router(router)

@app.get("/health")
def health_check():
    return {"status": "healthy"}

if __name__ == "__main__":
    import uvicorn
    # Port 8001, not 8000 — the Django backend (dubplan-backend) also defaults
    # to 8000, and the two run side by side during local dev.
    uvicorn.run("main:app", host="0.0.0.0", port=8001, reload=True)
