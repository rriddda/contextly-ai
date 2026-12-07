
import ollama
from retriever import search_documents


def ask_question(question, document_id=None):

    # 1. Retrieve relevant chunks from the PDF
    results = search_documents(question, document_id)

    # 2. Combine retrieved text
    context = "\n\n".join(results["documents"][0])

    # 3. Get the source page numbers
    pages = results["metadatas"][0]

    source_pages = sorted(set(
        page["page"] for page in pages
    ))

    # 4. Send the question and context to Llama
    response = ollama.chat(
        model="llama3.2:1b",
        messages=[
            {
                "role": "system",
                "content": (
                    "Answer the user's question using only the "
                    "provided document context. If the answer is "
                    "not in the context, say you cannot find it "
                    "in the document."
                )
            },
            {
                "role": "user",
                "content": f"""
Document context:
{context}

Question:
{question}
"""
            }
        ]
    )

    # 5. Extract the answer
    answer = response["message"]["content"]

    # 6. Return answer and source pages
    return {
        "answer": answer,
        "source_pages": source_pages
    }


if __name__ == "__main__":
    question = "How is AI used in healthcare?"

    answer = ask_question(question)

    print("\nQuestion:", question)
    print("\nAnswer:", answer["answer"])
    print("\nSource pages:", answer["source_pages"])