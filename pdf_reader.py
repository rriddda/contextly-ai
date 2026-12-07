
from pypdf import PdfReader


def extract_pdf_text(pdf_path):
    reader = PdfReader(pdf_path)

    pages = []

    for page_number, page in enumerate(reader.pages):
        text = page.extract_text() or ""

        pages.append({
            "page": page_number + 1,
            "text": text
        })

    return pages
