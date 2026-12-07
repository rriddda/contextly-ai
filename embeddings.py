
from sentence_transformers import SentenceTransformer
from sklearn.metrics.pairwise import cosine_similarity

model = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2")

sentences = [
    "AI helps doctors identify diseases.",
    "Artificial intelligence assists physicians in diagnosing illnesses.",
    "Python is used to build software applications."
]

embeddings = model.encode(sentences)

similarity = cosine_similarity(
    [embeddings[0]],
    [embeddings[1]]
)

print("Similarity score:", similarity[0][0])
