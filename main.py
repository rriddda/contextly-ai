
from pdf_reader import extract_pdf_text
from chunking import create_chunks


pdf_path = "data/documents/sample.pdf"

pages = extract_pdf_text(pdf_path)

for page in pages:
    chunks = create_chunks(page["text"])

    for i, chunk in enumerate(chunks):
        print(f"\nPage {page['page']} | Chunk {i + 1}")
        print(chunk)
