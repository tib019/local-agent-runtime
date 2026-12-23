"""
retriever.py – ChromaDB Retriever für Local Agent
"""

from pathlib import Path

try:
    import chromadb
    from chromadb.utils import embedding_functions
    HAS_CHROMA = True
except ImportError:
    HAS_CHROMA = False

PERSIST_DIR = Path(__file__).parent / 'chroma_db'
COLLECTION  = 'corpus'
EMBED_MODEL = 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2'


class CorpusRetriever:
    def __init__(self):
        if not HAS_CHROMA:
            raise ImportError('chromadb nicht installiert')
        self._client = chromadb.PersistentClient(path=str(PERSIST_DIR))
        ef = embedding_functions.SentenceTransformerEmbeddingFunction(
            model_name=EMBED_MODEL
        )
        self._col = self._client.get_collection(
            name=COLLECTION,
            embedding_function=ef,
        )

    def count(self) -> int:
        return self._col.count()

    def retrieve(self, query: str, k: int = 3) -> list:
        """Gibt k relevante Dokumente zurück."""
        if self._col.count() == 0:
            return []
        results = self._col.query(
            query_texts=[query],
            n_results=min(k, self._col.count()),
            include=['documents', 'metadatas', 'distances'],
        )
        docs = []
        for text, meta, dist in zip(
            results['documents'][0],
            results['metadatas'][0],
            results['distances'][0],
        ):
            docs.append({
                'text':     text,
                'source':   meta.get('source', 'unknown'),
                'category': meta.get('category', 'unknown'),
                'score':    round(1 - dist, 3),
            })
        return docs
