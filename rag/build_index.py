"""
build_index.py – ChromaDB Vektorindex für Local Agent
=========================================================
Lädt Korpusabschnitte (data/pretrain.jsonl) in einen ChromaDB-Index.
Wird vor dem ersten RAG-Chat-Durchlauf einmalig ausgeführt.

Nutzung:
  python rag/build_index.py
  python rag/build_index.py --reset   # Index neu aufbauen
"""

import json
import argparse
from pathlib import Path

try:
    import chromadb
    from chromadb.utils import embedding_functions
    HAS_CHROMA = True
except ImportError:
    HAS_CHROMA = False

DATA_FILE    = Path(__file__).resolve().parent.parent / 'data' / 'pretrain.jsonl'
PERSIST_DIR  = Path(__file__).parent / 'chroma_db'
COLLECTION   = 'corpus'
EMBED_MODEL  = 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2'


def build_index(reset: bool = False):
    if not HAS_CHROMA:
        print('chromadb nicht installiert: pip install chromadb sentence-transformers')
        return

    if not DATA_FILE.exists():
        print(f'Trainingsdaten nicht gefunden: {DATA_FILE}')
        print('Führe zuerst aus: python training/prepare_corpus.py')
        return

    print('Local Agent – ChromaDB Index aufbauen')
    print('=' * 50)

    client = chromadb.PersistentClient(path=str(PERSIST_DIR))
    ef     = embedding_functions.SentenceTransformerEmbeddingFunction(
        model_name=EMBED_MODEL
    )

    if reset:
        try:
            client.delete_collection(COLLECTION)
            print('  Alter Index gelöscht.')
        except Exception:
            pass

    collection = client.get_or_create_collection(
        name=COLLECTION,
        embedding_function=ef,
        metadata={'hnsw:space': 'cosine'},
    )

    # Bestehende Dokumente
    existing = collection.count()
    print(f'  Bestehende Dokumente: {existing}')
    if existing > 0 and not reset:
        print('  Index bereits vorhanden. Nutze --reset um neu aufzubauen.')
        return

    # Daten laden
    records = []
    with open(DATA_FILE, encoding='utf-8') as f:
        for line in f:
            rec = json.loads(line.strip())
            records.append(rec)

    print(f'  {len(records)} Datensätze geladen.')

    # In ChromaDB schreiben (Batches à 500)
    batch_size = 500
    total = 0
    for i in range(0, len(records), batch_size):
        batch = records[i:i + batch_size]
        ids       = [f'doc_{i + j}' for j in range(len(batch))]
        documents = [r.get('text', '') for r in batch]
        metas     = [{
            'source':   r.get('source', 'unknown'),
            'title':    r.get('title', '')[:200],
            'category': r.get('category', 'unknown'),
        } for r in batch]

        # Leere Dokumente filtern
        valid = [(id_, doc, meta)
                 for id_, doc, meta in zip(ids, documents, metas)
                 if doc.strip()]
        if not valid:
            continue
        ids_v, docs_v, metas_v = zip(*valid)

        collection.add(ids=list(ids_v), documents=list(docs_v), metadatas=list(metas_v))
        total += len(ids_v)
        print(f'  Indexiert: {total}/{len(records)}', end='\r')

    print(f'\n  Fertig: {total} Dokumente in ChromaDB gespeichert.')
    print(f'  Pfad: {PERSIST_DIR}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--reset', action='store_true',
                        help='Index komplett neu aufbauen')
    args = parser.parse_args()
    build_index(reset=args.reset)
