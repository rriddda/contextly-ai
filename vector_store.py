
import chromadb
from sentence_transformers import SentenceTransformer
import uuid

from document_processor import process_document


# 1. Load embedding model
model = SentenceTransformer(
    "sentence-transformers/all-MiniLM-L6-v2"
)


# 2. Connect to ChromaDB
client = chromadb.PersistentClient(
    path="./chroma_db"
)

collection = client.get_or_create_collection(
    name="documents",
    embedding_function=None
)


# 3. Store an uploaded document
def store_document(pdf_path):

    # Process the PDF
    chunks, metadata = process_document(pdf_path)

    if not chunks:
        raise ValueError("No readable text found in this PDF.")

    # Generate embeddings
    embeddings = model.encode(chunks).tolist()

    # Generate a unique document ID
    document_id = str(uuid.uuid4())

    # Add document ID to each chunk's metadata
    for item in metadata:
        item["document_id"] = document_id

    # Generate unique chunk IDs
    ids = [
        f"{document_id}_{i}"
        for i in range(len(chunks))
    ]

    # Store chunks, embeddings and metadata
    collection.add(
        ids=ids,
        documents=chunks,
        embeddings=embeddings,
        metadatas=metadata
    )

    # Return upload information
    return {
        "document_id": document_id,
        "total_chunks": len(chunks)
    }
