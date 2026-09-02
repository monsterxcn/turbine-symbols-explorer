#!/usr/bin/env python3
"""Generate a local, citation-preserving OCR sidecar for the knowledge index.

This script never uploads source files. It uses a caller-provided local
RapidOCR runtime, renders PDF pages with Poppler, and writes only recognized
text plus source hashes/page numbers. Every generated page is unreviewed;
human review must be recorded separately after comparison with the source.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path, PurePosixPath
from typing import Any, Iterable


SUPPORTED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".gif", ".bmp", ".tif", ".tiff"}


def sha256(path: Path, block_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while block := handle.read(block_size):
            digest.update(block)
    return digest.hexdigest()


def safe_source_path(root: Path, relative: str) -> tuple[str, Path]:
    if not relative.strip() or "\\" in relative:
        raise ValueError("--input 必须是使用 / 的非空相对路径")
    pure = PurePosixPath(relative)
    if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
        raise ValueError(f"输入路径不能越出资料根目录：{relative}")
    path = root.joinpath(*pure.parts).resolve()
    try:
        path.relative_to(root)
    except ValueError as error:
        raise ValueError(f"输入路径不能越出资料根目录：{relative}") from error
    if not path.is_file():
        raise ValueError(f"输入文件不存在：{relative}")
    if path.suffix.casefold() not in SUPPORTED_EXTENSIONS:
        raise ValueError(f"只支持 PDF 或图片：{relative}")
    return pure.as_posix(), path


def page_selection(value: str | None, total: int) -> list[int]:
    if total < 1:
        raise ValueError("源文件没有可识别页面")
    if not value:
        return list(range(1, total + 1))
    selected: set[int] = set()
    for raw_part in value.split(","):
        part = raw_part.strip()
        if re.fullmatch(r"\d+", part):
            selected.add(int(part))
            continue
        match = re.fullmatch(r"(\d+)-(\d+)", part)
        if not match:
            raise ValueError(f"页范围格式错误：{part}")
        start, end = map(int, match.groups())
        if end < start:
            raise ValueError(f"页范围倒置：{part}")
        selected.update(range(start, end + 1))
    if not selected or min(selected) < 1 or max(selected) > total:
        raise ValueError(f"页范围必须在 1..{total} 之间")
    return sorted(selected)


def pdf_page_count(path: Path) -> int:
    try:
        from pypdf import PdfReader  # type: ignore
        return len(PdfReader(str(path)).pages)
    except Exception as error:
        raise ValueError(f"无法读取 PDF 页数 {path.name}: {error or type(error).__name__}") from error


def poppler_command(explicit: Path | None) -> str:
    if explicit:
        executable = explicit.resolve()
        if not executable.is_file():
            raise ValueError(f"pdftoppm 不存在：{executable}")
        return str(executable)
    command = shutil.which("pdftoppm")
    if not command:
        raise ValueError("找不到 pdftoppm；请用 --pdftoppm 指定本地 Poppler 可执行文件")
    return command


def render_pdf_page(command: str, source: Path, page: int, dpi: int, directory: Path) -> Path:
    prefix = directory / f"page-{page:06d}"
    process = subprocess.run(
        [command, "-f", str(page), "-l", str(page), "-singlefile", "-png", "-r", str(dpi), str(source), str(prefix)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=180,
        check=False,
    )
    output = prefix.with_suffix(".png")
    if process.returncode != 0 or not output.is_file():
        detail = process.stderr.strip() or f"exit {process.returncode}"
        raise ValueError(f"PDF 第 {page} 页渲染失败：{detail}")
    return output


def rapidocr_runtime(runtime: Path | None) -> tuple[Any, str]:
    if runtime:
        runtime_path = runtime.resolve()
        if not runtime_path.is_dir():
            raise ValueError(f"RapidOCR 运行时目录不存在：{runtime_path}")
        sys.path.insert(0, str(runtime_path))
    try:
        module = importlib.import_module("rapidocr_onnxruntime")
        engine = module.RapidOCR()
    except Exception as error:
        raise ValueError(f"无法加载本地 rapidocr_onnxruntime：{error or type(error).__name__}") from error
    version = str(getattr(module, "__version__", "unknown"))
    if version == "unknown":
        try:
            from importlib.metadata import version as package_version
            version = package_version("rapidocr-onnxruntime")
        except Exception:
            pass
    return engine, version


def recognize(engine: Any, image: Path) -> tuple[str, float, int]:
    response = engine(str(image))
    result = response[0] if isinstance(response, tuple) and len(response) >= 1 else response
    rows: list[tuple[float, float, str, float]] = []
    for index, item in enumerate(result or []):
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            raise ValueError(f"RapidOCR 第 {index + 1} 条结果结构无效")
        box, text, confidence = item[0], item[1], item[2]
        if not isinstance(text, str) or not text.strip():
            continue
        if not isinstance(confidence, (int, float)) or isinstance(confidence, bool) or not 0 <= float(confidence) <= 1:
            raise ValueError(f"RapidOCR 第 {index + 1} 条置信度无效")
        try:
            xs = [float(point[0]) for point in box]
            ys = [float(point[1]) for point in box]
            x, y = min(xs), min(ys)
        except Exception:
            x, y = 0.0, float(index)
        rows.append((y, x, text.strip(), float(confidence)))
    rows.sort(key=lambda item: (round(item[0] / 12), item[1], item[0]))
    if not rows:
        return "", 0.0, 0
    return "\n".join(item[2] for item in rows), sum(item[3] for item in rows) / len(rows), len(rows)


def document_pages(
    engine: Any,
    source: Path,
    pages: Iterable[int],
    total_pages: int,
    dpi: int,
    pdftoppm: str | None,
) -> list[dict[str, Any]]:
    output: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="turbine-ocr-") as temporary:
        directory = Path(temporary)
        for page in pages:
            image = source
            if source.suffix.casefold() == ".pdf":
                if not pdftoppm:
                    raise ValueError("PDF OCR 缺少 pdftoppm")
                image = render_pdf_page(pdftoppm, source, page, dpi, directory)
            started = time.perf_counter()
            text, confidence, lines = recognize(engine, image)
            progress = {
                "file": source.name,
                "page": page,
                "totalPages": total_pages,
                "lines": lines,
                "meanConfidence": round(confidence, 6) if lines else None,
                "seconds": round(time.perf_counter() - started, 3),
            }
            print(json.dumps(progress, ensure_ascii=False), file=sys.stderr, flush=True)
            if not text:
                continue
            output.append({
                "page": page,
                "text": text,
                "meanConfidence": round(confidence, 6),
                "reviewed": False,
            })
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate a local OCR sidecar without uploading source files")
    parser.add_argument("source", type=Path, help="maintenance material root directory")
    parser.add_argument("output", type=Path, help="UTF-8 OCR sidecar JSON")
    parser.add_argument("--input", action="append", required=True, help="relative PDF/image path; repeat for multiple files")
    parser.add_argument("--pages", help="page selection applied to PDFs, for example 1,3-5; default is all pages")
    parser.add_argument("--dpi", type=int, default=180, help="PDF render resolution, 96..400")
    parser.add_argument("--runtime", type=Path, help="directory containing an isolated rapidocr_onnxruntime installation")
    parser.add_argument("--pdftoppm", type=Path, help="local Poppler pdftoppm executable")
    args = parser.parse_args()

    root = args.source.resolve()
    if not root.is_dir():
        print(f"source is not a directory: {root}", file=sys.stderr)
        return 2
    if args.dpi < 96 or args.dpi > 400:
        print("--dpi 必须在 96 到 400 之间", file=sys.stderr)
        return 2
    try:
        inputs: list[tuple[str, Path]] = []
        seen: set[str] = set()
        for value in args.input:
            relative, path = safe_source_path(root, value)
            if relative in seen:
                raise ValueError(f"重复输入文件：{relative}")
            seen.add(relative)
            inputs.append((relative, path))
        engine, engine_version = rapidocr_runtime(args.runtime)
        needs_pdf = any(path.suffix.casefold() == ".pdf" for _, path in inputs)
        poppler = poppler_command(args.pdftoppm) if needs_pdf else None
        documents: list[dict[str, Any]] = []
        for relative, path in inputs:
            total_pages = pdf_page_count(path) if path.suffix.casefold() == ".pdf" else 1
            pages = page_selection(args.pages, total_pages) if path.suffix.casefold() == ".pdf" else [1]
            recognized = document_pages(engine, path, pages, total_pages, args.dpi, poppler)
            if not recognized:
                raise ValueError(f"没有从输入文件识别到文本：{relative}")
            documents.append({"relativePath": relative, "sha256": sha256(path), "pages": recognized})
        payload = {
            "schemaVersion": 1,
            "engine": {
                "name": "RapidOCR ONNX Runtime",
                "version": engine_version,
                "languages": ["zh-Hans", "en"],
            },
            "documents": documents,
        }
        output = args.output.resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        temporary = output.with_name(f".{output.name}.{os.getpid()}.tmp")
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(temporary, output)
        print(json.dumps({"output": str(output), "documents": len(documents), "pages": sum(len(item["pages"]) for item in documents)}, ensure_ascii=False))
        return 0
    except Exception as error:
        print(f"OCR sidecar 生成失败: {error or type(error).__name__}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
