import os
import sys

# Ensure python_parser is in sys.path
sys.path.append(os.getcwd())

from document_reader import DocumentReader

print("================ RAW CCSL ROW DETAIL AUDIT ================")

path = "../FALL II CCSL 24 FPS CONTINUOUS CAPSTONE BK changes updated.docx"
data = DocumentReader.read(path)
rows = data["rows"]

print(f"Total Rows: {len(rows)}")

for idx in range(20, 24):
    print(f"\n--- Row {idx} ---")
    row = rows[idx]
    for k, v in sorted(row.items()):
        val_str = str(v).replace('\n', '\\n').replace('\t', '\\t')
        print(f"  {k:8s} : {val_str[:200]}")

print("===========================================================")
