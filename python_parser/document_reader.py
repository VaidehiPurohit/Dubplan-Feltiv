import os
import io
import json
import zipfile
from pathlib import Path
import docx
import fitz  # PyMuPDF
from striprtf.striprtf import rtf_to_text
import pandas as pd
import re
from typing import Any, Dict, List

class DocumentReader:
    @staticmethod
    def read(file_path: str) -> Dict[str, Any]:
        """
        Reads any file and returns a structured layout dict:
        - For spreadsheet/subtitle formats:
          {
             "type": "table",
             "headers": [col1, col2, ...],
             "rows": [ {col1: val1, col2: val2, ...}, ... ]
          }
        - For unstructured document formats (PDF, TXT, DOCX without tables):
          {
             "type": "blocks",
             "blocks": [ {"text": "...", "metadata": {"page": 1, "line": 1}}, ... ]
          }
        """
        path = Path(file_path)
        ext = path.suffix.lower()
        
        if not path.exists():
            raise FileNotFoundError(f"File not found: {file_path}")
            
        if ext in [".xlsx", ".xls", ".csv"]:
            return DocumentReader._read_spreadsheet(path, ext)
        elif ext in [".srt", ".vtt"]:
            return DocumentReader._read_subtitle(path, ext)
        elif ext == ".docx":
            return DocumentReader._read_docx(path)
        elif ext == ".pdf":
            return DocumentReader._read_pdf(path)
        elif ext == ".rtf":
            return DocumentReader._read_rtf(path)
        elif ext == ".txt":
            return DocumentReader._read_txt(path)
        elif ext == ".json":
            return DocumentReader._read_json(path)
        elif ext == ".zip":
            return DocumentReader._read_zip(path)
        else:
            raise ValueError(f"Unsupported file format: {ext}")

    @staticmethod
    def _read_spreadsheet(path: Path, ext: str) -> Dict[str, Any]:
        header_row = 0
        keywords = {
            "speaker", "character", "character name", "dialogue", 
            "start time", "end time", "time in", "time out", "tc in", "tc_in", "tc out", "tc_out"
        }

        if ext == ".xlsx" or ext == ".xls":
            # 1. Read raw sheet names
            xl = pd.ExcelFile(path, engine='openpyxl')
            sheet_names = xl.sheet_names
            print(f"[DOC] Excel Workbook Sheets found: {sheet_names}", flush=True)
            
            selected_sheet = sheet_names[0]
            best_score = -1
            best_df = None
            best_header_row = 0
            
            # 2. Score each sheet to locate the canonical script tab with real character names
            for sheet in sheet_names:
                try:
                    raw = pd.read_excel(xl, sheet_name=sheet, header=None)
                    h_row = 0
                    for idx, row in raw.head(20).iterrows():
                        row_values = [str(val).strip().lower() for val in row.values if pd.notna(val)]
                        match_count = sum(1 for val in row_values if val in keywords or any(kw in val for kw in keywords))
                        if match_count >= 2:
                            h_row = idx
                            break
                            
                    df_sheet = pd.read_excel(xl, sheet_name=sheet, header=h_row)
                    cols = [str(c).lower().replace("_", " ").strip() for c in df_sheet.columns]
                    char_col = next((df_sheet.columns[i] for i, c in enumerate(cols) if c in ("character", "speaker", "char", "name", "character name")), None)
                    
                    if char_col:
                        speakers = [
                            str(val).strip().upper() for val in df_sheet[char_col].dropna().values 
                            if str(val).strip() and str(val).strip().lower() != "nan"
                        ]
                        generic_names = {"MALE VOICE", "FEMALE VOICE", "CHILD", "WHITEBOARD", "TEXT LABEL", "NARRATOR", "SONG", "TITLE CARD", "UNKNOWN"}
                        non_generic_speakers = {s for s in speakers if s not in generic_names}
                        score = len(non_generic_speakers)
                        print(f"[DOC] Sheet '{sheet}' evaluated. Headers detected at row {h_row}. Unique non-generic speakers score: {score}", flush=True)
                        
                        if score > best_score:
                            best_score = score
                            selected_sheet = sheet
                            best_df = df_sheet
                            best_header_row = h_row
                except Exception as sheet_exc:
                    print(f"[DOC] Failed to evaluate sheet '{sheet}': {sheet_exc}", flush=True)
                    
            print(f"[DOC] Selected Canonical Sheet: '{selected_sheet}' (score: {best_score})", flush=True)
            if best_df is not None:
                df = best_df
                header_row = best_header_row
            else:
                df = pd.read_excel(path, sheet_name=selected_sheet, header=0, engine='openpyxl')
                header_row = 0
        else:
            raw = pd.read_csv(path, header=None)
            for idx, row in raw.head(20).iterrows():
                row_values = [str(val).strip().lower() for val in row.values if pd.notna(val)]
                match_count = sum(1 for val in row_values if val in keywords or any(kw in val for kw in keywords))
                if match_count >= 2:
                    header_row = idx
                    break
            df = pd.read_csv(path, header=header_row)
            
        print("[DOC] Header row:", header_row)
        print("[DOC] Columns:", df.columns.tolist())
        print(df.head())
            
        # Clean columns
        df.columns = [str(c).strip() for c in df.columns]
        # Replace NaN with None
        df = df.where(pd.notnull(df), None)
        
        rows = df.to_dict(orient="records")
        
        # Directly normalize any datetime.time objects in the Python dict list before JSON serialization
        import datetime
        for row in rows:
            for col, val in row.items():
                if isinstance(val, datetime.time) or type(val).__name__ == 'time':
                    if val.microsecond > 0:
                        ms = val.microsecond // 1000
                        row[col] = f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}:{ms:03d}"
                    else:
                        row[col] = f"{val.hour:02d}:{val.minute:02d}:{val.second:02d}"
                        
        return {
            "type": "table",
            "headers": list(df.columns),
            "rows": rows
        }

    @staticmethod
    def _read_subtitle(path: Path, ext: str) -> Dict[str, Any]:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            content = f.read()
            
        # Normalize line endings
        content = content.replace("\r\n", "\n").replace("\r", "\n")
        
        # Subtitle timecode pattern
        pattern = re.compile(
            r'(\d{1,2}:\d{2}:\d{2}[,.]\d{3}|\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3}|\d{2}:\d{2}[,.]\d{3})'
        )
        
        lines = content.split("\n")
        rows = []
        i = 0
        dialogue_idx = 1
        
        while i < len(lines):
            line = lines[i].strip()
            match = pattern.search(line)
            if match:
                start_t = match.group(1)
                end_t = match.group(2)
                
                text_lines = []
                i += 1
                while i < len(lines):
                    next_line = lines[i].strip()
                    if not next_line:
                        break
                    if next_line.isdigit() and i + 1 < len(lines) and pattern.search(lines[i+1]):
                        break
                    if pattern.search(next_line):
                        break
                    text_lines.append(next_line)
                    i += 1
                text_str = " ".join(text_lines).strip()
                if text_str:
                    # Strip HTML tags
                    text_clean = re.sub(r'<[^>]*>', '', text_str).strip()
                    
                    rows.append({
                        "id": str(dialogue_idx),
                        "start_time": start_t,
                        "end_time": end_t,
                        "text": text_clean,
                        # Pass raw line for potential extraction
                        "raw_line": f"[{start_t} --> {end_t}] {text_clean}"
                    })
                    dialogue_idx += 1
            else:
                i += 1
                
        return {
            "type": "table",
            "headers": ["id", "start_time", "end_time", "text", "raw_line"],
            "rows": rows
        }

    @staticmethod
    def _read_docx(path: Path) -> Dict[str, Any]:
        doc = docx.Document(path)
        
        # If DOCX contains tables, extract the tables as a primary structured source
        if doc.tables:
            print(f"[DocumentReader] DOCX contains {len(doc.tables)} tables. Parsing structured table layout.")
            rows = []
            headers = []
            
            # Use the first table to establish headers
            first_table = doc.tables[0]
            if len(first_table.rows) > 0:
                seen_header_cells = set()
                headers = []
                for idx, cell in enumerate(first_table.rows[0].cells):
                    cell_id = cell._tc
                    if cell_id not in seen_header_cells:
                        seen_header_cells.add(cell_id)
                        headers.append(cell.text.strip())
                    else:
                        headers.append("")
                # Fallback to col_0, col_1 if headers are empty/duplicate
                headers = [h if h else f"col_{idx}" for idx, h in enumerate(headers)]
                
            for table in doc.tables:
                for idx, row in enumerate(table.rows):
                    if table == doc.tables[0] and idx == 0:
                        continue # Skip header row of first table
                    row_data = {}
                    seen_row_cells = set()
                    for col_idx, cell in enumerate(row.cells):
                        col_name = headers[col_idx] if col_idx < len(headers) else f"col_{col_idx}"
                        cell_id = cell._tc
                        if cell_id not in seen_row_cells:
                            seen_row_cells.add(cell_id)
                            row_data[col_name] = cell.text.strip()
                        else:
                            row_data[col_name] = ""
                    rows.append(row_data)
            return {
                "type": "table",
                "headers": headers,
                "rows": rows
            }
            
        # Fallback to paragraphs as text blocks
        blocks = []
        for idx, para in enumerate(doc.paragraphs):
            text = para.text.strip()
            if text:
                blocks.append({
                    "text": text,
                    "metadata": {"line_number": idx + 1}
                })
        return {
            "type": "blocks",
            "blocks": blocks
        }

    @staticmethod
    def _read_pdf(path: Path) -> Dict[str, Any]:
        blocks = []
        with fitz.open(str(path)) as doc:
            for page_num, page in enumerate(doc):
                # We extract layout blocks to preserve columns and paragraph relationships better than flat get_text()
                page_blocks = page.get_text("blocks")
                # Block structure: (x0, y0, x1, y1, "text", block_no, block_type)
                # Sort blocks top-to-bottom, left-to-right
                page_blocks = sorted(page_blocks, key=lambda b: (round(b[1], 1), round(b[0], 1)))
                
                for b_idx, b in enumerate(page_blocks):
                    text = b[4].strip()
                    if text:
                        blocks.append({
                            "text": text,
                            "metadata": {
                                "page": page_num + 1,
                                "block_number": b_idx + 1,
                                "coordinates": [b[0], b[1], b[2], b[3]]
                            }
                        })
        return {
            "type": "blocks",
            "blocks": blocks
        }

    @staticmethod
    def _read_rtf(path: Path) -> Dict[str, Any]:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            content = f.read()
        text = rtf_to_text(content)
        return DocumentReader._text_to_blocks(text)

    @staticmethod
    def _read_txt(path: Path) -> Dict[str, Any]:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        return DocumentReader._text_to_blocks(text)

    @staticmethod
    def _text_to_blocks(text: str) -> Dict[str, Any]:
        blocks = []
        lines = text.split("\n")
        for idx, line in enumerate(lines):
            line_clean = line.strip()
            if line_clean:
                blocks.append({
                    "text": line_clean,
                    "metadata": {"line_number": idx + 1}
                })
        return {
            "type": "blocks",
            "blocks": blocks
        }

    @staticmethod
    def _read_json(path: Path) -> Dict[str, Any]:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            data = json.load(f)
            
        # If it's already a flat list of dicts, represent as a table
        if isinstance(data, list) and all(isinstance(item, dict) for item in data):
            headers = list(data[0].keys()) if len(data) > 0 else []
            return {
                "type": "table",
                "headers": headers,
                "rows": data
            }
        # Otherwise wrap the entire string as a block
        return {
            "type": "blocks",
            "blocks": [{"text": json.dumps(data, indent=2), "metadata": {"source": "json"}}]
        }

    @staticmethod
    def _read_zip(path: Path) -> Dict[str, Any]:
        # Concatenate content of zipped files
        text_parts = []
        SUPPORTED_IN_ZIP = {".txt", ".srt", ".csv", ".docx", ".pdf", ".rtf"}
        
        with zipfile.ZipFile(path, "r") as z:
            file_list = sorted([fi for fi in z.infolist() if not fi.is_dir()], key=lambda x: x.filename)
            for file_info in file_list:
                inner_ext = Path(file_info.filename).suffix.lower()
                if inner_ext not in SUPPORTED_IN_ZIP:
                    continue
                    
                with z.open(file_info) as f:
                    raw_bytes = f.read()
                
                # Write a temporary file on disk or wrap bytes.
                # To be completely robust and preserve structured parsing inside zip files,
                # we can extract them to a temp folder and read them.
                import tempfile
                with tempfile.NamedTemporaryFile(suffix=inner_ext, delete=False) as temp_f:
                    temp_f.write(raw_bytes)
                    temp_f_name = temp_f.name
                    
                try:
                    result = DocumentReader.read(temp_f_name)
                    if result["type"] == "table":
                        for r in result["rows"]:
                            r["zip_source_file"] = file_info.filename
                        text_parts.append(result)
                    else:
                        for b in result["blocks"]:
                            b["metadata"]["zip_source_file"] = file_info.filename
                        text_parts.append(result)
                finally:
                    if os.path.exists(temp_f_name):
                        os.remove(temp_f_name)
                        
        # Merge zip contents into one standard structure
        # If all extracted files are tables, concatenate rows
        if all(t["type"] == "table" for t in text_parts):
            all_rows = []
            all_headers = set()
            for t in text_parts:
                all_rows.extend(t["rows"])
                all_headers.update(t["headers"])
            return {
                "type": "table",
                "headers": list(all_headers) + ["zip_source_file"],
                "rows": all_rows
            }
        # Fallback to blocks
        all_blocks = []
        for t in text_parts:
            if t["type"] == "blocks":
                all_blocks.extend(t["blocks"])
            else:
                # Convert table rows to descriptive blocks
                for r in t["rows"]:
                    row_str = " | ".join(f"{k}: {v}" for k, v in r.items() if v is not None)
                    all_blocks.append({
                        "text": row_str,
                        "metadata": {"zip_source_file": r.get("zip_source_file")}
                    })
        return {
            "type": "blocks",
            "blocks": all_blocks
        }
