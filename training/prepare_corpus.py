"""
prepare_corpus.py – Trainingskorpus für Local Agent
=====================================================
Baut zwei Dateien für das QLoRA-Training (training/finetune_qlora.py):

  data/pretrain.jsonl  Fließtext-Abschnitte  → Wissen und Sprache
                       {"text", "source", "author", "title", "category"}
  data/sft.jsonl       Frage-Antwort-Dialoge → Verhalten und Rolle
                       {"messages": [system, user, assistant], "source", "category"}

Quellen
  1. Online:      training/sources.json (Kapitel werden auf Wunsch mitgeladen)
  2. Eigene Texte: data/corpus/own/**/*.txt|.md              → Kategorie "eigene"
  3. Bücher:      data/books/<kategorie>/**/*.txt|.md|.pdf|.epub
                  z. B. data/books/it/, data/books/recht/  → Kategorie = Ordnername
  4. Q&A:         data/qa/*.jsonl, je Zeile {"question", "answer"} oder {"messages": [...]}
                  plus die handgeschriebenen Beispiele unten

data/ steht in .gitignore: Korpus und Bücher landen nie auf GitHub.
Bücher, die urheberrechtlich geschützt sind, nur für das eigene Training nutzen
und weder den Korpus noch das damit trainierte Modell veröffentlichen.

Nutzung
  python training/prepare_corpus.py                  # alles
  python training/prepare_corpus.py --offline        # ohne Online-Quellen
  python training/prepare_corpus.py --max-pages 3    # nur 3 Seiten je Online-Quelle (Test)

PDF braucht `pypdf` (pip install pypdf). EPUB, TXT und MD gehen ohne Zusatzpakete.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests

ROOT       = Path(__file__).resolve().parent.parent
DATA_DIR   = ROOT / 'data'
WEB_CACHE  = DATA_DIR / 'corpus' / 'web'
OWN_DIR    = DATA_DIR / 'corpus' / 'own'
BOOKS_DIR  = DATA_DIR / 'books'
QA_DIR     = DATA_DIR / 'qa'
SOURCES    = Path(__file__).resolve().parent / 'sources.json'

USER_AGENT = 'Local Agent-corpus-builder/2.0 (private research)'

SYSTEM_PROMPT = (
    'Du bist Local Agent, ein lokaler Assistent. Antworte auf Deutsch, präzise und sachlich. '
    'Nenne Quellen, wenn möglich.'
)


# ── Text aus HTML ──────────────────────────────────────────────────────────────
class _TextExtractor(HTMLParser):
    SKIP  = {'script', 'style', 'nav', 'header', 'footer', 'noscript'}
    BLOCK = {'p', 'div', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'tr'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.links: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self._skip += 1
        if tag == 'a':
            href = dict(attrs).get('href')
            if href:
                self.links.append(href)
        if tag in self.BLOCK:
            self.parts.append('\n\n' if tag != 'br' else '\n')

    def handle_endtag(self, tag):
        if tag in self.SKIP and self._skip:
            self._skip -= 1
        if tag in self.BLOCK and tag != 'br':
            self.parts.append('\n\n')

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def html_to_text(html: str) -> tuple[str, list[str]]:
    p = _TextExtractor()
    p.feed(html)
    return clean_text(''.join(p.parts)), p.links


BOILERPLATE = re.compile(
    r'Zurück zum (Gesamt|Inhalts)verzeichnis|'
    r'<<\s*Inhalt|Kap\.\s*\S+\s*>>|^\s*(Inhalt|Nächstes Kapitel|Vorheriges Kapitel)\s*$',
    re.IGNORECASE,
)


def drop_boilerplate(text: str) -> str:
    """Entfernt kurze Navigationsabsätze von Web-Seiten (Brotkrumen, Verweise)."""
    keep = [p for p in text.split('\n\n')
            if not (BOILERPLATE.search(p) and len(p.split()) < 60)]
    return '\n\n'.join(keep)


def clean_text(text: str) -> str:
    text = text.replace('\r', '')
    text = re.sub(r'(\w)-\n(\w)', r'\1\2', text)          # Silbentrennung am Zeilenende (PDF)
    text = re.sub(r'[ \t ]+', ' ', text)
    text = re.sub(r' *\n *', '\n', text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()


# ── Online-Quellen ─────────────────────────────────────────────────────────────
def _get(url: str, delay: float) -> str:
    time.sleep(delay)
    resp = requests.get(url, timeout=30, headers={'User-Agent': USER_AGENT})
    resp.raise_for_status()
    if not resp.encoding or resp.encoding.lower() == 'iso-8859-1':
        resp.encoding = resp.apparent_encoding
    return resp.text


def chapter_links(index_url: str, links: list[str]) -> list[str]:
    """Kapitel-Links im selben Ordner wie die Inhaltsseite, in Reihenfolge, ohne Duplikate."""
    base = index_url.rsplit('/', 1)[0] + '/'
    seen, out = set(), []
    for href in links:
        url = urljoin(index_url, href.split('#')[0])
        if not url.startswith(base) or url == index_url:
            continue
        if not urlparse(url).path.lower().endswith(('.htm', '.html')):
            continue
        if url not in seen:
            seen.add(url)
            out.append(url)
    return out


def load_web_source(src: dict, max_pages: int | None, delay: float) -> str:
    cache_dir = WEB_CACHE / src['key']
    cache_dir.mkdir(parents=True, exist_ok=True)
    full = cache_dir / '_full.txt'
    if full.exists() and max_pages is None:
        return full.read_text(encoding='utf-8')

    index_text, links = html_to_text(_get(src['url'], delay))
    pages = chapter_links(src['url'], links) if src.get('follow_links') else []
    if max_pages is not None:
        pages = pages[:max_pages]

    texts = [] if pages else [index_text]
    for i, url in enumerate(pages, 1):
        cache = cache_dir / f'{i:03d}.txt'
        if cache.exists():
            texts.append(cache.read_text(encoding='utf-8'))
            continue
        try:
            text, _ = html_to_text(_get(url, delay))
            cache.write_text(text, encoding='utf-8')
            texts.append(text)
        except Exception as e:  # einzelne Kapitel dürfen fehlen
            print(f'      Kapitel übersprungen ({url}): {e}')
    result = drop_boilerplate('\n\n'.join(t for t in texts if t))
    if max_pages is None:
        full.write_text(result, encoding='utf-8')
    return result


# ── Lokale Dateien ─────────────────────────────────────────────────────────────
def read_pdf(path: Path) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        print(f'      PDF übersprungen, pypdf fehlt (pip install pypdf): {path.name}')
        return ''
    reader = PdfReader(str(path))
    return clean_text('\n'.join((page.extract_text() or '') for page in reader.pages))


def read_epub(path: Path) -> str:
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        order: list[str] = []
        opf = next((n for n in names if n.endswith('.opf')), None)
        if opf:  # Lesereihenfolge aus dem Spine
            xml = z.read(opf).decode('utf-8', 'ignore')
            items = {}
            for tag in re.findall(r'<item\b[^>]*>', xml):
                iid, href = re.search(r'\bid="([^"]+)"', tag), re.search(r'\bhref="([^"]+)"', tag)
                if iid and href:
                    items[iid.group(1)] = href.group(1)
            base = opf.rsplit('/', 1)[0] + '/' if '/' in opf else ''
            for idref in re.findall(r'<itemref\b[^>]*\bidref="([^"]+)"', xml):
                if idref in items:
                    order.append(base + items[idref])
        if not order:
            order = sorted(n for n in names if n.lower().endswith(('.xhtml', '.html', '.htm')))
        texts = []
        for name in order:
            if name in names:
                text, _ = html_to_text(z.read(name).decode('utf-8', 'ignore'))
                texts.append(text)
    return clean_text('\n\n'.join(texts))


def read_file(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix in ('.txt', '.md'):
        return clean_text(path.read_text(encoding='utf-8', errors='ignore'))
    if suffix == '.pdf':
        return read_pdf(path)
    if suffix == '.epub':
        return read_epub(path)
    return ''


def local_documents() -> list[dict]:
    docs = []
    for path in sorted(OWN_DIR.rglob('*')):
        if path.suffix.lower() in ('.txt', '.md'):
            docs.append({'path': path, 'category': 'eigene', 'author': '', 'title': path.stem})
    for path in sorted(BOOKS_DIR.rglob('*')):
        if path.suffix.lower() in ('.txt', '.md', '.pdf', '.epub'):
            rel = path.relative_to(BOOKS_DIR)
            category = rel.parts[0] if len(rel.parts) > 1 else 'sonstiges'
            docs.append({'path': path, 'category': category, 'author': '', 'title': path.stem})
    return docs


# ── Abschnitte ─────────────────────────────────────────────────────────────────
def chunk_words(text: str, size: int, overlap: int, min_words: int = 80) -> list[str]:
    """Teilt an Absatzgrenzen in Abschnitte von etwa `size` Wörtern."""
    chunks: list[list[str]] = []
    current: list[str] = []
    for para in text.split('\n\n'):
        words = para.split()
        if not words:
            continue
        while len(words) > size:  # sehr lange Absätze hart teilen
            if current:
                chunks.append(current)
                current = []
            chunks.append(words[:size])
            words = words[size - overlap:]
        if current and len(current) + len(words) > size:
            chunks.append(current)
            current = current[-overlap:] if overlap else []
        current = current + words
    if current:
        chunks.append(current)
    return [' '.join(c) for c in chunks if len(c) >= min_words]


def header(meta: dict) -> str:
    head = meta.get('title') or ''
    if meta.get('author'):
        head += f" – {meta['author']}"
    if meta.get('year'):
        head += f" ({meta['year']})"
    return head


# ── Q&A ────────────────────────────────────────────────────────────────────────
HANDCRAFTED_QA = [
    ('Was ist Retrieval Augmented Generation (RAG)?',
     'Bei RAG sucht ein Retriever zuerst passende Textabschnitte in einem Dokumentenbestand, meist über '
     'Embeddings und einen Vektorindex. Diese Abschnitte werden dem Sprachmodell zusammen mit der Frage '
     'übergeben. Das Modell kann sich so auf Inhalte stützen, die nicht in seinen Trainingsdaten stehen, '
     'und die Quellen lassen sich nennen.'),
    ('Wie unterscheidet sich QLoRA von vollständigem Fine-Tuning?',
     'Beim vollständigen Fine-Tuning werden alle Gewichte angepasst. QLoRA lädt das Basismodell in 4 Bit, '
     'lässt es eingefroren und trainiert nur kleine Zusatzmatrizen (LoRA-Adapter). Das senkt den '
     'Speicherbedarf stark, sodass auch eine einzelne Consumer-GPU für kleinere Modelle reichen kann.'),
    ('Wann ist RAG sinnvoller als Fine-Tuning?',
     'RAG passt, wenn sich Wissen oft ändert oder Antworten auf Quellen zurückführbar sein müssen. '
     'Fine-Tuning passt eher, wenn Stil, Format oder Verhalten angepasst werden sollen. Beides lässt sich '
     'kombinieren.'),
    ('Was bedeutet das Kontextfenster eines Sprachmodells?',
     'Das Kontextfenster ist die Höchstzahl an Tokens, die ein Modell in einem Durchlauf verarbeiten kann. '
     'System-Prompt, Verlauf, Tool-Beschreibungen und Antwort teilen sich diesen Platz. Wird er '
     'überschritten, schneiden manche Server ältere Teile ohne Fehlermeldung ab.'),
]


def chat(question: str, answer: str) -> list[dict]:
    return [{'role': 'system', 'content': SYSTEM_PROMPT},
            {'role': 'user', 'content': question},
            {'role': 'assistant', 'content': answer}]


def load_qa() -> list[dict]:
    rows = [{'messages': chat(q, a), 'source': 'handcrafted', 'category': 'technik'} for q, a in HANDCRAFTED_QA]
    for path in sorted(QA_DIR.glob('*.jsonl')):
        for n, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                print(f'      Zeile {n} in {path.name} ist kein gültiges JSON, übersprungen')
                continue
            if 'messages' in rec:
                msgs = rec['messages']
                if msgs and msgs[0].get('role') != 'system':
                    msgs = [{'role': 'system', 'content': SYSTEM_PROMPT}] + msgs
            elif 'question' in rec and 'answer' in rec:
                msgs = chat(rec['question'], rec['answer'])
            else:
                continue
            rows.append({'messages': msgs, 'source': path.stem, 'category': rec.get('category', 'eigene')})
    return rows


# ── Hauptprogramm ──────────────────────────────────────────────────────────────
def main() -> int:
    ap = argparse.ArgumentParser(description='Baut den Local Agent-Trainingskorpus.')
    ap.add_argument('--offline', action='store_true', help='Online-Quellen überspringen')
    ap.add_argument('--max-pages', type=int, default=None, help='max. Kapitel je Online-Quelle (Test)')
    ap.add_argument('--delay', type=float, default=1.0, help='Pause zwischen Web-Abrufen in Sekunden')
    ap.add_argument('--chunk-words', type=int, default=600, help='Wörter je Abschnitt (~800 Tokens)')
    ap.add_argument('--overlap', type=int, default=60)
    args = ap.parse_args()

    for d in (WEB_CACHE, OWN_DIR, BOOKS_DIR, QA_DIR):
        d.mkdir(parents=True, exist_ok=True)

    print('Local Agent – Korpus-Aufbau')
    print('=' * 50)
    pretrain: list[dict] = []
    seen: set[str] = set()

    def add_text(text: str, meta: dict) -> int:
        count = 0
        for chunk in chunk_words(text, args.chunk_words, args.overlap):
            digest = hashlib.sha1(chunk.encode('utf-8')).hexdigest()
            if digest in seen:
                continue
            seen.add(digest)
            pretrain.append({'text': f'{header(meta)}\n\n{chunk}', 'source': meta.get('key') or meta['title'],
                             'author': meta.get('author', ''), 'title': meta['title'],
                             'category': meta['category']})
            count += 1
        return count

    if not args.offline:
        sources = json.loads(SOURCES.read_text(encoding='utf-8'))['sources']
        print(f'\n  Online-Quellen ({len(sources)}):')
        for src in sources:
            print(f"    {src['author']}: {src['title'][:45]} …", end=' ', flush=True)
            try:
                text = load_web_source(src, args.max_pages, args.delay)
                print(f'{add_text(text, src)} Abschnitte')
            except Exception as e:
                print(f'Fehler, übersprungen: {e}')

    docs = local_documents()
    print(f'\n  Lokale Dateien ({len(docs)}):')
    for doc in docs:
        try:
            text = read_file(doc['path'])
        except Exception as e:
            print(f"    {doc['path'].name}: Fehler, übersprungen: {e}")
            continue
        n = add_text(text, doc) if text else 0
        print(f"    [{doc['category']}] {doc['path'].name}: {n} Abschnitte")

    sft = load_qa()

    with open(DATA_DIR / 'pretrain.jsonl', 'w', encoding='utf-8') as f:
        for row in pretrain:
            f.write(json.dumps(row, ensure_ascii=False) + '\n')
    with open(DATA_DIR / 'sft.jsonl', 'w', encoding='utf-8') as f:
        for row in sft:
            f.write(json.dumps(row, ensure_ascii=False) + '\n')

    words = sum(len(r['text'].split()) for r in pretrain)
    print(f'\n  pretrain.jsonl: {len(pretrain)} Abschnitte, ~{words:,} Wörter (~{int(words * 1.4):,} Tokens)')
    by_cat: dict[str, int] = {}
    for r in pretrain:
        by_cat[r['category']] = by_cat.get(r['category'], 0) + 1
    for cat, n in sorted(by_cat.items(), key=lambda x: -x[1]):
        print(f'    {cat:<15} {n:>6}')
    print(f'  sft.jsonl:      {len(sft)} Dialoge')
    print(f'  Gespeichert in: {DATA_DIR}')
    if len(sft) < 200:
        print('\n  Hinweis: Für stabiles Verhalten sind ein paar hundert Q&A-Paare in data/qa/ sinnvoll.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
