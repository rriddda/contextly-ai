
import chromadb
from sentence_transformers import SentenceTransformer

# Load the same embedding model
model = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2")

# Connect to existing database
client = chromadb.PersistentClient(path="./chroma_db")

collection = client.get_collection(
    name="documents",
    embedding_function=None
)



def search_documents(question, document_id=None):

    # Convert question into an embedding
    question_embedding = model.encode([question]).tolist()

    # Search settings
    search_options = {
        "query_embeddings": question_embedding,
        "n_results": 3
    }

    # Filter by document ID if provided
    if document_id:
        search_options["where"] = {
            "document_id": document_id
        }

    # Search ChromaDB
    results = collection.query(**search_options)

    return results



if __name__ == "__main__":
    question = "How is AI used in healthcare?"

    results = search_documents(question)

    for i in range(len(results["documents"][0])):
        print("\nResult:", i + 1)
        print("Text:", results["documents"][0][i])
        print("Page:", results["metadatas"][0][i]["page"])
        print("Distance:", results["distances"][0][i])