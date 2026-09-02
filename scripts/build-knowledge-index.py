#!/usr/bin/env python3
"""Build a local, citation-preserving maintenance knowledge package.

The source directory is never modified. The output contains relative paths,
content hashes, extracted chunks and extraction metadata; it does not upload
or copy source files. Optional document libraries are used when available.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import hashlib
import html
import io
import json
import os
import re
import sys
from pathlib import Path, PurePosixPath
from typing import Any, Iterable, Iterator


TEXT_EXTENSIONS = {
    ".txt", ".md", ".csv", ".tsv", ".log", ".ini", ".cfg", ".conf", ".xml", ".xsl",
    ".html", ".htm", ".json", ".properties", ".h", ".c", ".cpp", ".py", ".java",
}
DOCUMENT_EXTENSIONS = {".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt"}
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".bmp", ".tif", ".tiff"}
ARCHIVE_EXTENSIONS = {".zip", ".rar", ".7z", ".jar"}
REVIEWABLE_DOCUMENT_EXTENSIONS = {
    ".txt", ".md", ".html", ".htm", ".pdf", ".docx", ".doc", ".xlsx", ".xls",
    ".pptx", ".ppt",
}

# These checks deliberately produce review candidates, never an automatic
# replacement, merge or "latest version" decision.  The feature sketch keeps
# a full 10 GB local library auditable without persisting extracted source text
# a second time in the manifest.
NEAR_DUPLICATE_MIN_TEXT_CHARS = 400
NEAR_DUPLICATE_MIN_OVERLAP = 0.86
SIMILARITY_SAMPLE_LIMIT = 4096
SIMILARITY_SKETCH_SIZE = 128
MAX_AUDIT_CANDIDATES = 10_000
MAX_SIMILARITY_BUCKET = 48
MAX_SIMILARITY_PAIR_PATHS = 100_000
VERSION_HINT = re.compile(
    r"(?ix)(?:\b(?:version|ver|rev|release|v)\s*[-_ ]*|(?:版本|版次|修订(?:版)?|版本号)\s*[:：#vV]?\s*)([A-Za-z]?\d+(?:[._-]\d+){0,5}[A-Za-z]?)"
)
CANONICAL_NAME_NOISE = re.compile(r"(?ix)(?:副本|复制|拷贝|copy|final|最终|更新|update|draft|草稿)\s*\d*")
DATE_IN_NAME = re.compile(r"(?<!\d)(?:19|20)\d{2}[-_.年 ]?(?:0?[1-9]|1[0-2])[-_.月 ]?(?:0?[1-9]|[12]\d|3[01])?(?:日)?")
RELATION_NAME_NOISE = re.compile(
    r"(?ix)(?:已审核(?:优化)?|审核(?:版)?|已完成|完成|已优化|优化|修订(?:版)?|定稿|注释)"
)
LEADING_DOCUMENT_NUMBER = re.compile(r"^\s*\d+(?:[.\-_]\d+)*(?:\s*[.、]\s*|\s+)?")
SOFTWARE_IMAGE_PATH_MARKERS = {
    "软件", "plugins", "plugin", "configuration", "workspace", "jre", "visu",
    "program files", "drivewindow", "modscan32",
}


def rel_path(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


def category_for(relative: str) -> str:
    first = relative.split("/", 1)[0]
    return first or "未分类"


def safe_decode(data: bytes) -> tuple[str, str]:
    for encoding in ("utf-8", "gb18030"):
        try:
            return data.decode(encoding), encoding.upper()
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace"), "UTF-8-REPLACED"


def clean_text(value: str) -> str:
    value = html.unescape(value).replace("\ufeff", "").replace("\x00", " ")
    value = re.sub(r"[ \t]+", " ", value)
    value = re.sub(r"\n{3,}", "\n\n", value)
    return value.strip()


def normalized_version(value: str) -> str:
    """Format an observed version clue for comparison; it is not validation."""
    return re.sub(r"\s+", "", value).upper().replace("_", ".")


def version_clues(relative: str, segments: Iterable[tuple[str, str]]) -> list[dict[str, str]]:
    """Keep raw, locally observed version-like text with its source location."""
    clues: list[dict[str, str]] = []
    candidates = [("file-name", "文件名", Path(relative).stem)]
    # Covers and first paragraphs usually contain a document version. Scanning
    # only the leading text keeps a large PPT/PDF from becoming an audit cost.
    for locator, text in segments:
        if locator == "解析失败":
            continue
        candidates.append(("extracted-text", locator, text[:16_000]))
    seen: set[tuple[str, str, str]] = set()
    for source, locator, value in candidates:
        for match in VERSION_HINT.finditer(value):
            clue = normalized_version(match.group(1))
            key = (source, locator, clue)
            if key in seen:
                continue
            seen.add(key)
            clues.append({"value": clue, "source": source, "locator": locator})
    return clues


def canonical_document_key(name: str) -> str | None:
    """Compare only a conservative filename stem after explicit version noise."""
    value = Path(name).stem.casefold()
    value = VERSION_HINT.sub(" ", value)
    value = DATE_IN_NAME.sub(" ", value)
    value = CANONICAL_NAME_NOISE.sub(" ", value)
    value = re.sub(r"[^a-z0-9\u3400-\u9fff]+", "", value)
    return value if len(value) >= 4 else None


def is_reviewable_document_entry(entry: dict[str, Any]) -> bool:
    """Limit relationship review to human-readable maintenance documents.

    Configuration, recorder and software-package text stays indexed and
    searchable, but is not useful in a document revision/duplicate audit.
    """
    return str(entry.get("extension", "")).casefold() in REVIEWABLE_DOCUMENT_EXTENSIONS and entry.get("extraction") in {
        "text-extracted", "partial-extraction"
    }


def normalized_relation_name(name: str) -> str:
    """Remove explicit revision/list noise without discarding the document topic."""
    value = Path(name).stem.casefold()
    value = LEADING_DOCUMENT_NUMBER.sub("", value)
    value = VERSION_HINT.sub(" ", value)
    value = DATE_IN_NAME.sub(" ", value)
    value = CANONICAL_NAME_NOISE.sub(" ", value)
    value = RELATION_NAME_NOISE.sub(" ", value)
    return re.sub(r"[^a-z0-9\u3400-\u9fff]+", "", value)


def related_document_names(left_name: str, right_name: str) -> bool:
    """Require filename evidence that similar bodies concern the same topic.

    Office fault trees often share nearly all template cells while describing
    unrelated alarms. Body overlap alone therefore creates misleading review
    work. This title check only filters candidates; it never decides that two
    documents are equivalent.
    """
    left = normalized_relation_name(left_name)
    right = normalized_relation_name(right_name)
    if len(left) < 4 or len(right) < 4:
        return False
    if left == right:
        return True
    shorter, longer = sorted((left, right), key=len)
    if len(shorter) >= 6 and shorter in longer:
        return True

    identifier = re.compile(r"[a-z][a-z0-9]{5,}")
    if set(identifier.findall(left)) & set(identifier.findall(right)):
        return True

    def bigrams(value: str) -> set[str]:
        return {value[index:index + 2] for index in range(len(value) - 1)}

    left_pairs = bigrams(left)
    right_pairs = bigrams(right)
    shared = len(left_pairs & right_pairs)
    denominator = min(len(left_pairs), len(right_pairs))
    return shared >= 4 and denominator > 0 and shared / denominator >= 0.55


def text_similarity_profile(parts: Iterable[str]) -> dict[str, Any] | None:
    """Create a bounded local text sketch for conservative near-duplicate review.

    Numbers are normalized here so a revised manual that only changes a version,
    date or setpoint can still be surfaced. The resulting score is explicitly an
    estimate, therefore it must never decide that two procedures are equivalent.
    """
    text = clean_text("\n".join(parts))
    if len(text) < NEAR_DUPLICATE_MIN_TEXT_CHARS:
        return None
    if len(text) > 256_000:
        text = f"{text[:192_000]}\n{text[-64_000:]}"
    text = text.casefold()
    text = re.sub(r"\d+(?:[._/-]\d+){0,5}", "#", text)
    text = re.sub(r"\s+", "", text)
    if len(text) < NEAR_DUPLICATE_MIN_TEXT_CHARS:
        return None
    window = 32
    usable = max(1, len(text) - window + 1)
    stride = max(8, (usable + SIMILARITY_SAMPLE_LIMIT - 1) // SIMILARITY_SAMPLE_LIMIT)
    features: set[int] = set()
    for start in range(0, usable, stride):
        sample = text[start:start + window]
        if len(sample) < 8:
            continue
        features.add(int.from_bytes(hashlib.blake2b(sample.encode("utf-8"), digest_size=8).digest(), "big"))
    if not features:
        return None
    return {
        "featureCount": len(features),
        "sketch": sorted(features)[:SIMILARITY_SKETCH_SIZE],
    }


def error_text(kind: str, error: BaseException) -> str:
    """Keep a useful, stable failure reason even when an exception has no text."""
    detail = str(error).strip()
    return f"{kind}: {detail or type(error).__name__}"


def chunks(text: str, size: int, overlap: int) -> Iterator[tuple[int, str]]:
    text = clean_text(text)
    if not text:
        return
    start = 0
    while start < len(text):
        end = min(len(text), start + size)
        if end < len(text):
            boundary = max(text.rfind("\n\n", start, end), text.rfind("\n", start, end), text.rfind("。", start, end))
            if boundary > start + size // 2:
                end = boundary + (0 if text[boundary] == "\n" else 1)
        part = text[start:end].strip()
        if part:
            yield start, part
        if end >= len(text):
            break
        start = max(start + 1, end - overlap)


def iter_files(root: Path) -> Iterator[Path]:
    """Walk junctions safely; WPSDrive exposes category folders as reparse points."""
    visited: set[str] = set()
    for current, directories, names in os.walk(root, followlinks=True):
        directories.sort(key=str.casefold)
        names.sort(key=str.casefold)
        real = os.path.normcase(os.path.realpath(current))
        if real in visited:
            directories[:] = []
            continue
        visited.add(real)
        for name in names:
            path = Path(current) / name
            if path.is_file():
                yield path


def sha256(path: Path, block_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            block = handle.read(block_size)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def is_software_image_asset(relative: str) -> bool:
    """Separate bundled program UI assets from maintenance photos/diagrams."""
    parts = {part.casefold() for part in PurePosixPath(relative).parts[:-1]}
    return bool(parts & SOFTWARE_IMAGE_PATH_MARKERS)


def validated_ocr_sidecar(path: Path, root: Path) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    """Load OCR text only when it can be tied back to an unchanged local file.

    OCR execution is deliberately outside this indexer so sites may choose a
    local engine. This importer treats recognizer output as untrusted data and
    validates paths, hashes, page numbers, confidence and review state before
    any text becomes searchable.
    """
    try:
        payload = json.loads(path.read_text(encoding="utf-8-sig"))
    except Exception as error:
        raise ValueError(error_text("OCR sidecar JSON 读取失败", error)) from error
    if not isinstance(payload, dict) or payload.get("schemaVersion") != 1:
        raise ValueError("OCR sidecar schemaVersion 必须为 1")
    engine = payload.get("engine")
    if not isinstance(engine, dict):
        raise ValueError("OCR sidecar engine 缺失")
    engine_name = engine.get("name")
    engine_version = engine.get("version")
    languages = engine.get("languages")
    if not isinstance(engine_name, str) or not engine_name.strip():
        raise ValueError("OCR sidecar engine.name 缺失")
    if not isinstance(engine_version, str) or not engine_version.strip():
        raise ValueError("OCR sidecar engine.version 缺失")
    if not isinstance(languages, list) or not languages or any(not isinstance(item, str) or not item.strip() for item in languages):
        raise ValueError("OCR sidecar engine.languages 必须是非空文本数组")
    documents = payload.get("documents")
    if not isinstance(documents, list):
        raise ValueError("OCR sidecar documents 必须是数组")

    result: dict[str, dict[str, Any]] = {}
    root_resolved = root.resolve()
    for document_index, document in enumerate(documents):
        label = f"OCR sidecar documents[{document_index}]"
        if not isinstance(document, dict):
            raise ValueError(f"{label} 必须是对象")
        relative = document.get("relativePath")
        expected_hash = document.get("sha256")
        pages = document.get("pages")
        if not isinstance(relative, str) or not relative.strip() or "\\" in relative:
            raise ValueError(f"{label}.relativePath 必须是使用 / 的非空相对路径")
        pure = PurePosixPath(relative)
        if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
            raise ValueError(f"{label}.relativePath 不能越出资料根目录")
        source_path = root_resolved.joinpath(*pure.parts).resolve()
        try:
            source_path.relative_to(root_resolved)
        except ValueError as error:
            raise ValueError(f"{label}.relativePath 不能越出资料根目录") from error
        if not source_path.is_file():
            raise ValueError(f"{label}.relativePath 对应文件不存在：{relative}")
        if source_path.suffix.casefold() not in IMAGE_EXTENSIONS | {".pdf"}:
            raise ValueError(f"{label} 只支持 PDF 或图片：{relative}")
        if relative in result:
            raise ValueError(f"OCR sidecar 重复登记文件：{relative}")
        if not isinstance(expected_hash, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", expected_hash):
            raise ValueError(f"{label}.sha256 必须是 64 位十六进制")
        actual_hash = sha256(source_path)
        if actual_hash.casefold() != expected_hash.casefold():
            raise ValueError(f"OCR sidecar SHA-256 与源文件不一致：{relative}")
        if not isinstance(pages, list) or not pages:
            raise ValueError(f"{label}.pages 必须是非空数组")

        page_limit = 1
        if source_path.suffix.casefold() == ".pdf":
            try:
                from pypdf import PdfReader  # type: ignore
                page_limit = len(PdfReader(str(source_path)).pages)
            except Exception as error:
                raise ValueError(error_text(f"OCR sidecar 无法核对 PDF 页数 {relative}", error)) from error
        checked_pages: list[dict[str, Any]] = []
        seen_pages: set[int] = set()
        for page_index, page in enumerate(pages):
            page_label = f"{label}.pages[{page_index}]"
            if not isinstance(page, dict):
                raise ValueError(f"{page_label} 必须是对象")
            number = page.get("page")
            text = page.get("text")
            confidence = page.get("meanConfidence")
            reviewed = page.get("reviewed")
            if not isinstance(number, int) or isinstance(number, bool) or number < 1 or number > page_limit:
                raise ValueError(f"{page_label}.page 超出 1..{page_limit}")
            if number in seen_pages:
                raise ValueError(f"{label} 重复登记第 {number} 页")
            seen_pages.add(number)
            if not isinstance(text, str) or not clean_text(text):
                raise ValueError(f"{page_label}.text 不能为空")
            if not isinstance(confidence, (int, float)) or isinstance(confidence, bool) or not 0 <= float(confidence) <= 1:
                raise ValueError(f"{page_label}.meanConfidence 必须在 0 到 1 之间")
            if not isinstance(reviewed, bool):
                raise ValueError(f"{page_label}.reviewed 必须是布尔值")
            checked_pages.append({
                "page": number,
                "text": clean_text(text),
                "meanConfidence": float(confidence),
                "reviewed": reviewed,
            })
        result[relative] = {
            "sha256": actual_hash,
            "engine": engine_name.strip(),
            "engineVersion": engine_version.strip(),
            "languages": [item.strip() for item in languages],
            "sourcePages": page_limit,
            "pages": sorted(checked_pages, key=lambda item: item["page"]),
        }
    summary = {
        "schemaVersion": 1,
        "sourceFile": path.name,
        "sidecarSha256": sha256(path),
        "engine": engine_name.strip(),
        "engineVersion": engine_version.strip(),
        "languages": [item.strip() for item in languages],
        "documentCount": len(result),
        "pageCount": sum(len(item["pages"]) for item in result.values()),
    }
    return result, summary


def chunk_id_prefix(relative: str, digest: str) -> str:
    """Keep exact duplicate files auditable without giving their chunks duplicate IDs."""
    identity = f"{relative}\0{digest}".encode("utf-8")
    return hashlib.sha256(identity).hexdigest()[:24]


def text_segments(path: Path) -> list[tuple[str, str]]:
    """Return (location, text) segments with stable human-readable locators."""
    suffix = path.suffix.lower()
    if suffix in TEXT_EXTENSIONS:
        text, _ = safe_decode(path.read_bytes())
        if suffix in {".html", ".htm", ".xml", ".xsl"}:
            text = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>", " ", text, flags=re.I)
            text = re.sub(r"<[^>]+>", " ", text)
        return [("文本", text)]

    if suffix == ".pdf":
        try:
            from pypdf import PdfReader  # type: ignore
            # Some damaged PDFs emit noisy parser warnings to stderr. Keep the
            # index run readable; the manifest still records a parse warning.
            warning_buffer = io.StringIO()
            with contextlib.redirect_stderr(warning_buffer):
                reader = PdfReader(str(path))
                return [(f"第 {index + 1} 页", page.extract_text() or "") for index, page in enumerate(reader.pages)]
        except Exception as error:  # pragma: no cover - depends on source files
            return [("解析失败", error_text("PDF 文本提取失败", error))]

    if suffix == ".docx":
        try:
            from docx import Document  # type: ignore
            document = Document(str(path))
            result: list[tuple[str, str]] = []
            for index, paragraph in enumerate(document.paragraphs, 1):
                if paragraph.text.strip():
                    result.append((f"段落 {index}", paragraph.text))
            for table_index, table in enumerate(document.tables, 1):
                try:
                    for row_index, row in enumerate(table.rows, 1):
                        values = [cell.text.strip() for cell in row.cells]
                        if any(values):
                            result.append((f"表格 {table_index} 行 {row_index}", " | ".join(values)))
                except Exception as error:  # pragma: no cover - depends on malformed OOXML
                    result.append(("解析失败", error_text(f"DOCX 表格 {table_index} 文本提取失败", error)))
            return result
        except Exception as error:  # pragma: no cover
            return [("解析失败", error_text("DOCX 文本提取失败", error))]

    if suffix == ".xlsx":
        try:
            from openpyxl import load_workbook  # type: ignore
            workbook = load_workbook(str(path), read_only=True, data_only=False)
            result: list[tuple[str, str]] = []
            for sheet in workbook.worksheets:
                try:
                    for row_number, row in enumerate(sheet.iter_rows(), 1):
                        values = ["" if cell.value is None else str(cell.value) for cell in row]
                        if any(value.strip() for value in values):
                            # Read-only worksheets may expose EmptyCell objects
                            # without column_letter; derive the last real cell
                            # from its numeric column instead.
                            columns = [
                                column for cell in row
                                if getattr(cell, "value", None) is not None
                                for column in [getattr(cell, "column", None)]
                                if isinstance(column, int) and column > 0
                            ]
                            last_column = max(columns, default=1)
                            from openpyxl.utils import get_column_letter  # type: ignore
                            last = get_column_letter(last_column)
                            result.append((f"工作表 {sheet.title} {row_number} 行 A:{last}", " | ".join(values)))
                except Exception as error:  # pragma: no cover - depends on malformed OOXML
                    result.append(("解析失败", error_text(f"XLSX 工作表 {sheet.title} 文本提取失败", error)))
            workbook.close()
            return result
        except Exception as error:  # pragma: no cover
            return [("解析失败", error_text("XLSX 文本提取失败", error))]

    if suffix == ".pptx":
        try:
            from pptx import Presentation  # type: ignore
            presentation = Presentation(str(path))
            result = []
            for slide_index, slide in enumerate(presentation.slides, 1):
                text = "\n".join(shape.text for shape in slide.shapes if hasattr(shape, "text") and shape.text.strip())
                if text.strip():
                    result.append((f"第 {slide_index} 页", text))
            return result
        except Exception as error:  # pragma: no cover
            return [("解析失败", error_text("PPTX 文本提取失败", error))]

    return []


def extract_entry(
    path: Path,
    root: Path,
    chunk_size: int,
    overlap: int,
    max_bytes: int | None,
    ocr_entry: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    relative = rel_path(path, root)
    stat = path.stat()
    suffix = path.suffix.lower()
    digest = sha256(path)
    chunk_prefix = chunk_id_prefix(relative, digest)
    base: dict[str, Any] = {
        "relativePath": relative,
        "name": path.name,
        "extension": suffix or "(none)",
        "category": category_for(relative),
        "size": stat.st_size,
        "modified": dt.datetime.fromtimestamp(stat.st_mtime, dt.timezone.utc).isoformat(),
        "sha256": digest,
    }
    canonical_name = canonical_document_key(path.name)
    if canonical_name:
        base["canonicalDocumentKey"] = canonical_name
    name_version_clues = version_clues(relative, [])
    if name_version_clues:
        base["versionClues"] = name_version_clues
    if ocr_entry is not None:
        records: list[dict[str, Any]] = []
        pages = ocr_entry["pages"]
        for page in pages:
            for offset, chunk in chunks(page["text"], chunk_size, overlap):
                records.append({
                    "id": f"{chunk_prefix}-{len(records):06d}",
                    "relativePath": relative,
                    "name": path.name,
                    "category": category_for(relative),
                    "extension": suffix or "(none)",
                    "sha256": digest,
                    "locator": f"第 {page['page']} 页",
                    "offset": offset,
                    "text": chunk,
                    "contentSource": "ocr",
                    "ocr": {
                        "engine": ocr_entry["engine"],
                        "engineVersion": ocr_entry["engineVersion"],
                        "languages": ocr_entry["languages"],
                        "page": page["page"],
                        "meanConfidence": page["meanConfidence"],
                        "reviewed": page["reviewed"],
                    },
                })
        confidences = [page["meanConfidence"] for page in pages]
        reviewed_pages = sum(1 for page in pages if page["reviewed"])
        base.update({
            "extraction": "ocr-extracted" if len(pages) == ocr_entry["sourcePages"] else "partial-ocr",
            "chunkCount": len(records),
            "ocr": {
                "engine": ocr_entry["engine"],
                "engineVersion": ocr_entry["engineVersion"],
                "languages": ocr_entry["languages"],
                "sourcePages": ocr_entry["sourcePages"],
                "importedPages": len(pages),
                "reviewedPages": reviewed_pages,
                "complete": len(pages) == ocr_entry["sourcePages"],
                "minimumMeanConfidence": min(confidences),
            },
        })
        return base, records, None
    if suffix in IMAGE_EXTENSIONS:
        extraction = "software-image-asset" if is_software_image_asset(relative) else "visual-review-required"
        base.update({"extraction": extraction, "chunkCount": 0})
        return base, [], None
    if path.name.startswith("~$"):
        base.update({"extraction": "temporary-file", "chunkCount": 0, "retryable": False})
        return base, [], None
    if suffix in ARCHIVE_EXTENSIONS or suffix not in TEXT_EXTENSIONS | DOCUMENT_EXTENSIONS:
        base.update({"extraction": "binary-metadata-only", "chunkCount": 0})
        return base, [], None
    if max_bytes is not None and stat.st_size > max_bytes:
        base.update({"extraction": "skipped-size-limit", "chunkCount": 0})
        return base, [], None

    segments = text_segments(path)
    clues = version_clues(relative, segments)
    if clues:
        base["versionClues"] = clues
    parse_errors = [text for location, text in segments if location == "解析失败"]
    parse_failed = bool(parse_errors)
    extracted = []
    records: list[dict[str, Any]] = []
    for location, text in segments:
        if location == "解析失败":
            continue
        text = clean_text(text)
        if not text:
            continue
        extracted.append(text)
        for offset, chunk in chunks(text, chunk_size, overlap):
            records.append({
                "id": f"{chunk_prefix}-{len(records):06d}",
                "relativePath": relative,
                "name": path.name,
                "category": category_for(relative),
                "extension": suffix or "(none)",
                "sha256": digest,
                "locator": location,
                "offset": offset,
                "text": chunk,
            })
    extraction = (
        "partial-extraction" if parse_failed and records
        else "parse-error" if parse_failed
        else "text-extracted" if records
        else "ocr-required" if suffix == ".pdf"
        else "empty-or-unreadable"
    )
    base.update({
        "extraction": extraction,
        "chunkCount": len(records),
        "textEncoding": safe_decode(path.read_bytes())[1] if suffix in TEXT_EXTENSIONS else None,
    })
    if parse_errors:
        base["error"] = "；".join(parse_errors[:3])
        base["retryable"] = True
    return base, records, text_similarity_profile(extracted)


def review_version_values(entry: dict[str, Any]) -> list[str]:
    """Use only one unambiguous filename version clue for a review candidate.

    A document body commonly mentions several software versions. Treating those
    mentions as the document's own version creates false conflicts, so body
    clues remain metadata only until a human reviews the file.
    """
    clues = entry.get("versionClues")
    if not isinstance(clues, list):
        return []
    filename_values = sorted({
        clue.get("value") for clue in clues
        if isinstance(clue, dict) and clue.get("source") == "file-name" and isinstance(clue.get("value"), str)
    })
    return filename_values if len(filename_values) == 1 else []


def relation_id(prefix: str, left_path: str, right_path: str, detail: str = "") -> str:
    value = f"{prefix}\0{left_path}\0{right_path}\0{detail}".encode("utf-8")
    return f"{prefix}-{hashlib.sha256(value).hexdigest()[:16]}"


def build_document_relationship_audit(
    files: list[dict[str, Any]],
    profiles: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], bool, list[dict[str, Any]], bool]:
    """Return bounded review candidates; all emitted relationships require a human check."""
    entries_by_path = {str(entry.get("relativePath")): entry for entry in files if entry.get("relativePath")}
    buckets: dict[tuple[int, ...], list[dict[str, Any]]] = {}
    for item in profiles:
        entry = entries_by_path.get(str(item.get("relativePath")))
        if not entry or not is_reviewable_document_entry(entry):
            continue
        sketch = item.get("sketch")
        if not isinstance(sketch, list) or len(sketch) < 4:
            continue
        for start in range(0, len(sketch) - 3, 4):
            buckets.setdefault(tuple(sketch[start:start + 4]), []).append(item)

    pair_paths: set[tuple[str, str]] = set()
    pair_limit_reached = False
    for bucket_key in sorted(buckets):
        bucket = buckets[bucket_key]
        # A ubiquitous boilerplate fragment is not useful evidence of document
        # similarity. Skipping its very large bucket also protects a complete
        # local library build from a quadratic candidate explosion.
        if len(bucket) < 2 or len(bucket) > MAX_SIMILARITY_BUCKET:
            continue
        for left_index, left in enumerate(bucket[:-1]):
            for right in bucket[left_index + 1:]:
                left_path, right_path = sorted((str(left["relativePath"]), str(right["relativePath"])))
                if left_path != right_path:
                    pair_paths.add((left_path, right_path))
                    if len(pair_paths) >= MAX_SIMILARITY_PAIR_PATHS:
                        pair_limit_reached = True
                        break
            if pair_limit_reached:
                break
        if pair_limit_reached:
            break

    near_all: list[dict[str, Any]] = []
    profile_by_path = {str(item["relativePath"]): item for item in profiles}
    for left_path, right_path in sorted(pair_paths):
        left = entries_by_path.get(left_path)
        right = entries_by_path.get(right_path)
        left_profile = profile_by_path.get(left_path)
        right_profile = profile_by_path.get(right_path)
        if not left or not right or not left_profile or not right_profile:
            continue
        if left.get("sha256") == right.get("sha256"):
            continue
        if not related_document_names(str(left.get("name", "")), str(right.get("name", ""))):
            continue
        left_sketch = set(left_profile.get("sketch", []))
        right_sketch = set(right_profile.get("sketch", []))
        denominator = min(len(left_sketch), len(right_sketch))
        if denominator == 0:
            continue
        overlap = len(left_sketch & right_sketch) / denominator
        if overlap < NEAR_DUPLICATE_MIN_OVERLAP:
            continue
        near_all.append({
            "id": relation_id("near", left_path, right_path),
            "leftPath": left_path,
            "rightPath": right_path,
            "overlapEstimate": round(overlap, 3),
            "leftFeatureCount": left_profile.get("featureCount"),
            "rightFeatureCount": right_profile.get("featureCount"),
            "basis": "文件名主题相关，且本地提取文本的抽样指纹高度重叠；不等于同一版本或可互换资料。",
            "requiresReview": True,
        })

    version_groups: dict[str, list[dict[str, Any]]] = {}
    for entry in files:
        key = entry.get("canonicalDocumentKey")
        if is_reviewable_document_entry(entry) and isinstance(key, str) and review_version_values(entry):
            version_groups.setdefault(key, []).append(entry)
    version_all: list[dict[str, Any]] = []
    version_limit_reached = False
    for key, entries in sorted(version_groups.items()):
        ordered = sorted(entries, key=lambda entry: str(entry.get("relativePath")))
        for left_index, left in enumerate(ordered[:-1]):
            for right in ordered[left_index + 1:]:
                if left.get("sha256") == right.get("sha256"):
                    continue
                left_path = str(left["relativePath"])
                right_path = str(right["relativePath"])
                left_versions = review_version_values(left)
                right_versions = review_version_values(right)
                shared = sorted(set(left_versions) & set(right_versions))
                kind = "version-conflict-candidate" if shared else "version-difference-candidate"
                reason = (
                    f"规范化文件名相同且版本线索均为 {', '.join(shared)}，但内容哈希不同；可能存在同版内容冲突。"
                    if shared else
                    f"规范化文件名相同，但版本线索不同：{', '.join(left_versions)} ↔ {', '.join(right_versions)}。"
                )
                version_all.append({
                    "id": relation_id("version", left_path, right_path, kind),
                    "kind": kind,
                    "canonicalDocumentKey": key,
                    "leftPath": left_path,
                    "rightPath": right_path,
                    "leftVersionClues": left_versions,
                    "rightVersionClues": right_versions,
                    "basis": "文件名中单一且明确的版本线索；不能据此确认适用机型、厂家或生效状态。",
                    "reason": reason,
                    "requiresReview": True,
                })
                if len(version_all) >= MAX_AUDIT_CANDIDATES:
                    version_limit_reached = True
                    break
            if version_limit_reached:
                break
        if version_limit_reached:
            break

    return (
        near_all[:MAX_AUDIT_CANDIDATES],
        pair_limit_reached or len(near_all) > MAX_AUDIT_CANDIDATES,
        version_all[:MAX_AUDIT_CANDIDATES],
        version_limit_reached,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Build a local citation-preserving maintenance knowledge package")
    parser.add_argument("source", type=Path, help="maintenance material root directory")
    parser.add_argument("output", type=Path, help="output package directory")
    parser.add_argument("--chunk-size", type=int, default=1400)
    parser.add_argument("--overlap", type=int, default=160)
    parser.add_argument("--max-files", type=int, default=0, help="limit files for a smoke run; 0 means all")
    parser.add_argument("--max-bytes", type=int, default=0, help="skip extractable files larger than this; 0 means no limit")
    parser.add_argument("--shard-bytes", type=int, default=0, help="rotate chunks output at approximately this many bytes; 0 keeps one chunks.ndjson")
    parser.add_argument("--ocr-sidecar", type=Path, help="import locally produced, citation-preserving OCR JSON")
    args = parser.parse_args()
    root = args.source.resolve()
    output = args.output.resolve()
    if not root.is_dir():
        print(f"source is not a directory: {root}", file=sys.stderr)
        return 2
    if args.chunk_size < 256 or args.overlap < 0 or args.overlap >= args.chunk_size:
        print("chunk-size must be >= 256 and overlap must be smaller than chunk-size", file=sys.stderr)
        return 2
    if args.shard_bytes < 0:
        print("shard-bytes must be >= 0", file=sys.stderr)
        return 2
    if args.ocr_sidecar and args.max_files:
        print("--ocr-sidecar 不能与 --max-files 同时使用，以免只导入部分 OCR 批次", file=sys.stderr)
        return 2

    ocr_entries: dict[str, dict[str, Any]] = {}
    ocr_summary: dict[str, Any] | None = None
    if args.ocr_sidecar:
        try:
            ocr_entries, ocr_summary = validated_ocr_sidecar(args.ocr_sidecar.resolve(), root)
        except Exception as error:
            print(error_text("OCR sidecar 校验失败", error), file=sys.stderr)
            return 2

    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / "manifest.json"
    # Rebuilds must not leave stale shards that a later browser load could pick
    # up accidentally. Only remove files generated by this script.
    for stale in output.glob("chunks-*.ndjson"):
        stale.unlink()
    chunks_path = output / "chunks.ndjson"
    if chunks_path.exists():
        chunks_path.unlink()
    files: list[dict[str, Any]] = []
    similarity_profiles: list[dict[str, Any]] = []
    counts: dict[str, int] = {}
    total_bytes = 0
    chunk_count = 0
    scanned = 0
    max_bytes = args.max_bytes or None
    shard_meta: list[dict[str, Any]] = []
    shard_handle = None
    shard_bytes = 0
    shard_chunks = 0
    shard_index = 0
    imported_ocr_paths: set[str] = set()

    def open_shard() -> Any:
        nonlocal shard_handle, shard_bytes, shard_chunks, shard_index
        if shard_handle is not None:
            shard_handle.close()
        shard_index += 1
        name = "chunks.ndjson" if args.shard_bytes == 0 else f"chunks-{shard_index:04d}.ndjson"
        path = output / name
        shard_handle = path.open("w", encoding="utf-8", newline="\n")
        shard_bytes = 0
        shard_chunks = 0
        shard_meta.append({"name": name, "bytes": 0, "chunkCount": 0})
        return shard_handle

    try:
        for path in iter_files(root):
            if args.max_files and len(files) >= args.max_files:
                break
            scanned += 1
            try:
                relative = rel_path(path, root)
                file_entry, records, similarity_profile = extract_entry(
                    path, root, args.chunk_size, args.overlap, max_bytes, ocr_entries.get(relative)
                )
                if relative in ocr_entries:
                    imported_ocr_paths.add(relative)
            except Exception as error:  # pragma: no cover - depends on source files
                relative = rel_path(path, root)
                file_entry = {
                    "relativePath": relative,
                    "name": path.name,
                    "category": category_for(relative),
                    "extraction": "metadata-error",
                    "error": error_text("文件元数据读取失败", error),
                    "retryable": True,
                }
                records = []
                similarity_profile = None
            files.append(file_entry)
            if similarity_profile is not None and file_entry.get("relativePath"):
                similarity_profiles.append({
                    "relativePath": file_entry["relativePath"],
                    **similarity_profile,
                })
            counts[file_entry.get("extraction", "unknown")] = counts.get(file_entry.get("extraction", "unknown"), 0) + 1
            total_bytes += int(file_entry.get("size", 0))
            for record in records:
                encoded = (json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
                if shard_handle is None or (args.shard_bytes and shard_chunks > 0 and shard_bytes + len(encoded) > args.shard_bytes):
                    open_shard()
                shard_handle.write(encoded.decode("utf-8"))
                shard_bytes += len(encoded)
                shard_chunks += 1
                shard_meta[-1]["bytes"] = shard_bytes
                shard_meta[-1]["chunkCount"] = shard_chunks
            chunk_count += len(records)
    finally:
        if shard_handle is not None:
            shard_handle.close()

    missing_ocr_paths = sorted(set(ocr_entries) - imported_ocr_paths)
    if missing_ocr_paths:
        print(
            "OCR sidecar 中的文件未进入本次索引（可能受 --max-files 限制）："
            + "；".join(missing_ocr_paths[:5]),
            file=sys.stderr,
        )
        return 2

    # Exact duplicates are useful for audit and version review. They are not
    # treated as near-duplicates or equivalent documents.
    by_hash: dict[str, list[dict[str, Any]]] = {}
    for entry in files:
        digest = entry.get("sha256")
        if digest:
            by_hash.setdefault(digest, []).append(entry)
    duplicate_groups = 0
    duplicate_files = 0
    for digest, entries in by_hash.items():
        if len(entries) < 2:
            continue
        duplicate_groups += 1
        duplicate_files += len(entries)
        canonical = min(entries, key=lambda item: str(item.get("relativePath", "")))
        group_id = digest[:16]
        for entry in entries:
            entry["duplicateGroup"] = group_id
            if entry is not canonical:
                entry["duplicateOf"] = canonical["relativePath"]

    near_duplicates, near_duplicates_limited, version_reviews, version_reviews_limited = build_document_relationship_audit(files, similarity_profiles)

    manifest = {
        "schemaVersion": 2,
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "sourceRootLabel": root.name,
        "privacy": "仅本机生成；chunks.ndjson 使用相对路径和内容哈希，不包含源文件副本。",
        "filesScanned": scanned,
        "filesIndexed": len(files),
        "totalBytes": total_bytes,
        "chunkCount": chunk_count,
        "extractionCounts": counts,
        "duplicateGroups": duplicate_groups,
        "duplicateFiles": duplicate_files,
        "nearDuplicateCandidates": near_duplicates,
        "nearDuplicateCandidateCount": len(near_duplicates),
        "nearDuplicateCandidatesTruncated": near_duplicates_limited,
        "versionReviewCandidates": version_reviews,
        "versionReviewCandidateCount": len(version_reviews),
        "versionReviewCandidatesTruncated": version_reviews_limited,
        "ocrImport": ocr_summary,
        "chunkSize": args.chunk_size,
        "overlap": args.overlap,
        "chunksFile": "chunks.ndjson" if args.shard_bytes == 0 else None,
        "chunksFiles": shard_meta,
        "files": files,
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(output), "files": len(files), "chunks": chunk_count, "extractionCounts": counts}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
