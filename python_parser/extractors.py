import os
import io
import zipfile
from pathlib import Path
import docx
import fitz  # PyMuPDF
from striprtf.striprtf import rtf_to_text
import pandas as pd
import pysrt


def extract_text_from_file(file_path: str) -> str:
    path = Path(file_path)
    ext = path.suffix.lower()

    if not path.exists():
        raise FileNotFoundError(f"File not found: {file_path}")

    return _extract_by_ext(path, ext, open_mode="path")


def _extract_by_ext(source, ext: str, open_mode: str = "path") -> str:
    """
    Extract text from a file by extension.
    source  : Path object  (open_mode="path")
              or bytes     (open_mode="bytes")
    """
    if open_mode == "bytes":
        raw = source  # raw is bytes
    else:
        raw = None    # will open from disk

    if ext == ".txt":
        if raw is not None:
            return raw.decode("utf-8", errors="ignore")
        with open(source, "r", encoding="utf-8", errors="ignore") as f:
            return f.read()

    elif ext == ".docx":
        buf = io.BytesIO(raw) if raw is not None else source
        doc = docx.Document(buf)
        paragraphs_text = [para.text for para in doc.paragraphs]
        tables_text = []

        print(f"[DOCX] Paragraph count: {len(doc.paragraphs)}")
        print(f"[DOCX] Table count: {len(doc.tables)}")

        for i, table in enumerate(doc.tables):
            print(f"[DOCX] Table {i+1} rows: {len(table.rows)}")
            for row in table.rows:
                row_text = []
                for cell in row.cells:
                    row_text.append(cell.text.strip())
                tables_text.append(" | ".join(row_text))
        para_extracted = "\n".join(paragraphs_text)
        table_extracted = "\n".join(tables_text)

        print(f"[DOCX] Characters extracted from paragraphs: {len(para_extracted)}")
        print(f"[DOCX] Characters extracted from tables: {len(table_extracted)}")

        return f"{para_extracted}\n{table_extracted}"
    elif ext == ".pdf":
        text = []
        if raw is not None:
            buf = io.BytesIO(raw)
            with fitz.open(stream=buf, filetype="pdf") as doc:
                for page in doc:
                    text.append(page.get_text())
        else:
            with fitz.open(str(source)) as doc:
                for page in doc:
                    text.append(page.get_text())
        return "\n".join(text)

    elif ext == ".rtf":
        if raw is not None:
            content = raw.decode("utf-8", errors="ignore")
        else:
            with open(source, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()
        return rtf_to_text(content)

    elif ext in [".xlsx", ".csv"]:
        buf = io.BytesIO(raw) if raw is not None else source
        if ext == ".xlsx":
            df = pd.read_excel(buf)
            # Normalize datetime.time objects to strings before serialization
            import datetime
            def normalize_time_cell(val):
                if isinstance(val, datetime.time):
                    if val.microsecond > 0:
                        ms = val.microsecond // 1000
                        return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}:{ms:02d}"
                    return f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}"
                return val
            for col in df.columns:
                df[col] = df[col].apply(normalize_time_cell)
        else:
            if raw is not None:
                import csv
                text = raw.decode("utf-8", errors="ignore")
                return text
            df = pd.read_csv(source)
        # Produce a readable dialogue-like text from any tabular data
        # Try to detect character / line columns
        cols = [c.lower() for c in df.columns]
        char_col = next((df.columns[i] for i, c in enumerate(cols) if c in ("character", "speaker", "char", "name")), None)
        line_col = next((df.columns[i] for i, c in enumerate(cols) if c in ("line", "dialogue", "text", "content", "script")), None)
        if char_col and line_col:
            lines = []
            for _, row in df.iterrows():
                lines.append(f"{row[char_col]}\n{row[line_col]}")
            return "\n\n".join(lines)
        return df.to_csv(index=False, sep="\t")

    elif ext == ".srt":
        if raw is not None:
            # pysrt needs a file; write temp or parse manually
            text_content = raw.decode("utf-8", errors="ignore")
            lines = text_content.split("\n")
            result = []
            current_text = []
            in_text = False
            for line in lines:
                line = line.strip()
                if line.isdigit():
                    if current_text:
                        result.append(" ".join(current_text))
                    current_text = []
                    in_text = False
                elif "-->" in line:
                    in_text = True
                elif in_text and line:
                    current_text.append(line)
            if current_text:
                result.append(" ".join(current_text))
            return "\n".join(result)
        subs = pysrt.open(str(source))
        return "\n\n".join([f"[{sub.start} - {sub.end}]\n{sub.text}" for sub in subs])

    elif ext == ".zip":
        SUPPORTED_IN_ZIP = {".txt", ".srt", ".csv", ".docx", ".pdf", ".rtf"}
        text_parts = []

        # Sort by filename to ensure concatenation order
        with zipfile.ZipFile(source, "r") as z:
            file_list = sorted([fi for fi in z.infolist() if not fi.is_dir()], key=lambda x: x.filename)
            for file_info in file_list:
                inner_ext = Path(file_info.filename).suffix.lower()
                if inner_ext not in SUPPORTED_IN_ZIP:
                    print(f"[ZIP] Skipping unsupported file: {file_info.filename}")
                    continue

                with z.open(file_info) as f:
                    raw_bytes = f.read()

                try:
                    extracted = _extract_by_ext(raw_bytes, inner_ext, open_mode="bytes")
                    text_parts.append(f"--- FILE: {file_info.filename} ---\n{extracted}")
                    print(f"[ZIP] Extracted {file_info.filename}: {len(extracted)} chars")
                except Exception as e:
                    print(f"[ZIP] Failed to extract {file_info.filename}: {e}")

        if not text_parts:
            raise ValueError("ZIP contains no supported script files (txt, srt, csv, docx, pdf, rtf)")

        print(f"[ZIP] Total extracted files: {len(text_parts)}")
        print(f"[ZIP] Total characters concatenated: {sum(len(part) for part in text_parts)}")
        return "\n\n".join(text_parts)

    else:
        raise ValueError(f"Unsupported file format: {ext}")
