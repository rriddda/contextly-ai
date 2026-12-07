from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi import FastAPI, UploadFile, File, HTTPException
from pydantic import BaseModel
from pathlib import Path
import shutil

from rag_pipeline import ask_question as run_rag
from vector_store import store_document


app = FastAPI(
    title="AI Knowledge Assistant",
    description="Upload PDFs and ask questions using RAG.",
    version="1.0.0"
)
app.mount("/static", StaticFiles(directory="static"), name="static")

class QuestionRequest(BaseModel):
    question: str
    document_id: str


UPLOAD_FOLDER = Path("data/documents")
UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)


@app.get("/")
def home():
    return FileResponse("static/index.html")


@app.post("/upload")
def upload_pdf(file: UploadFile = File(...)):

    # Check file extension
    if not file.filename or Path(file.filename).suffix.lower() != ".pdf":
        raise HTTPException(
            status_code=400,
            detail="Only PDF files are allowed."
        )

    # Save uploaded PDF
    file_path = UPLOAD_FOLDER / file.filename

    with file_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    try:
        result = store_document(str(file_path))
    except Exception as error:
        file_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    return {
        "message": "PDF uploaded and processed successfully!",
        "filename": file.filename,
        "document_id": result["document_id"],
        "total_chunks": result["total_chunks"]
    }


@app.post("/ask")
def ask_question(request: QuestionRequest):
    result = run_rag(request.question, request.document_id)
    return result
