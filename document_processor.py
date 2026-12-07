
from pdf_reader import extract_pdf_text
from chunking import create_chunks


def process_document(pdf_path):

    # 1. Extract text from PDF
    pages = extract_pdf_text(pdf_path)

    all_chunks = []
    all_metadata = []

    # 2. Split each page into chunks
    for page in pages:
        chunks = create_chunks(page["text"])

        for chunk in chunks:
            if chunk.strip():
                all_chunks.append(chunk)
                all_metadata.append({
                    "page": page["page"]
                })

    return all_chunks, all_metadata
