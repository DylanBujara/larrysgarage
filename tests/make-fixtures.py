"""Builds sample weekly files (tests/fixtures/*.xlsx|.docx) in the same layout as Larry's sheets,
using the real Week 11/12 data from tests/fixtures/data-baseline.json. Run: python3 tests/make-fixtures.py
"""
import json, zipfile, pathlib
from xml.sax.saxutils import escape

HERE = pathlib.Path(__file__).parent / "fixtures"
D = json.loads((HERE / "data-baseline.json").read_text())
W11, W12 = D["weeks"]["11"], D["weeks"]["12"]


def col(i):
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def xlsx(path, rows):
    strings, idx = [], {}
    cells = []
    for r, row in enumerate(rows, 1):
        cs = []
        for c, v in enumerate(row):
            if v is None:
                continue
            ref = f"{col(c)}{r}"
            if isinstance(v, (int, float)):
                cs.append(f'<c r="{ref}"><v>{v}</v></c>')
            else:
                if v not in idx:
                    idx[v] = len(strings)
                    strings.append(v)
                cs.append(f'<c r="{ref}" t="s"><v>{idx[v]}</v></c>')
        cells.append(f'<row r="{r}">{"".join(cs)}</row>')
    sheet = f'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{"".join(cells)}</sheetData></worksheet>'
    sst = '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + "".join(f"<si><t>{escape(s)}</t></si>" for s in strings) + "</sst>"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/worksheets/sheet1.xml", sheet)
        z.writestr("xl/sharedStrings.xml", sst)


def docx(path, paras, tables):
    W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    p = lambda t: f"<w:p><w:r><w:t>{escape(t)}</w:t></w:r></w:p>"
    tbl = lambda rows: "<w:tbl>" + "".join("<w:tr>" + "".join(f"<w:tc>{p(c)}</w:tc>" for c in r) + "</w:tr>" for r in rows) + "</w:tbl>"
    body = "".join(p(x) for x in paras) + "".join(tbl(t) for t in tables)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document {W}><w:body>{body}</w:body></w:document>')


# Picks sheet for week 11: row 1 has the week number; player rows; "FAV" header; games; "BYE".
rows = [["LARRY'S GARAGE WEEK", 11]]
for name, picks in W11["picks"].items():
    row = [name] + picks + [None] * (17 - len(picks)) + [None, D["totals"]["10"].get(name, 0)]
    rows.append(row)
rows.append(["FAV   LINE   DOG"])
games = W11["games"]
for i in range(0, len(games), 2):
    rows.append(["   ".join(f'{g["fav"]} {g["spr"]} {g["dog"]}' for g in games[i:i + 2])])
rows.append(["BYE: none"])
xlsx(HERE / "week11-picks.xlsx", rows)

# Standings doc for week 12: "WEEK 12", the week-12 spreads table, then standings after week 11.
games_tbl = [["FAVORITE", "LINE", "UNDERDOG"]] + [[g["fav"], str(g["spr"]), g["dog"]] for g in W12["games"]]
names = list(D["totals"]["11"])
st = [["#", "NAME", "WK", "PREV", "TOTAL"] * 2]
for i in range(0, len(names), 2):
    r = []
    for j, n in enumerate(names[i:i + 2]):
        r += [str(i + j + 1), n.upper() if j else n, str(W11["scores"][n]), str(D["totals"]["10"][n]), str(D["totals"]["11"][n])]
    st.append(r)
docx(HERE / "week12-standings.docx", ["LARRY'S GARAGE", "WEEK 12", D["note"]], [games_tbl, st])
print("wrote fixtures")

# Same picks sheet, but the first player left slot 2 blank and typo'd slot 4 ("CCHI").
gaps = [list(r) for r in rows]
gaps[1][2] = None
gaps[1][4] = "ZZZ"
xlsx(HERE / "week11-picks-gaps.xlsx", gaps)

# A 13-game week where unused slots 3-1 are filled with "XXX" (as Larry does on bye weeks).
xxx = [list(r) for r in rows]
for r in xxx[1:]:
    if r and isinstance(r[0], str) and r[0] in W11["picks"]:
        for c in (14, 15, 16): r[c] = "XXX"
xlsx(HERE / "week11-picks-xxx.xlsx", xxx)
