#!/usr/bin/env python3
"""Fetch Bank of Israel data and write data.js / data.json for the site.
Run daily (see .github/workflows/update-data.yml). Needs: pip install xlrd"""
import csv, datetime, io, json, os, sys, time, urllib.request
import xlrd

API = "https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS"
FILES = "https://www.boi.org.il/boi_files/Pikuah/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

def get(url):
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "site-data-updater"})
            with urllib.request.urlopen(req, timeout=90) as r:
                return r.read()
        except Exception as e:
            if attempt == 2 or "404" in str(e):
                raise RuntimeError(f"{url}: {e}")
            time.sleep(4 * (attempt + 1))

def series(flow, key, start):
    text = get(f"{API}/{flow}/1.0/{key}?format=csv&startperiod={start}").decode("utf-8-sig")
    rows = sorted((x["TIME_PERIOD"], float(x["OBS_VALUE"])) for x in csv.DictReader(io.StringIO(text))
                  if x.get("OBS_VALUE") not in (None, "", "NaN"))
    if not rows:
        raise RuntimeError(f"{flow}/{key}: empty")
    return rows

def latest(flow, key, start):
    p, v = series(flow, key, start)[-1]
    return {"date": p, "value": round(v, 3)}

def serial(v):
    return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(v))).isoformat()

def num(v):
    return round(v, 3) if isinstance(v, float) and 0 < v < 30 else None

def averages(filename, sheet, date_col, buckets):
    """Official average rates used for early-repayment fees: [effective_from, overall, *short..long]."""
    sh = xlrd.open_workbook(file_contents=get(FILES + filename)).sheet_by_name(sheet)
    out = []
    for r in range(sh.nrows):
        row = [sh.cell_value(r, c) for c in range(sh.ncols)]
        if isinstance(row[date_col], float) and row[date_col] > 30000 and num(row[0]):
            out.append([serial(row[date_col]), num(row[0])] + [num(row[c]) for c in buckets])
    if len(out) < 100:
        raise RuntimeError(f"{filename}: only {len(out)} rows, layout may have changed")
    return sorted(out, key=lambda x: x[0])

def main():
    today = datetime.date.today()
    recent = (today - datetime.timedelta(days=45)).isoformat()
    months = (today - datetime.timedelta(days=200)).isoformat()[:7]
    br = series("BR", "MNT_RIB_BOI_D", recent)[-1]
    data = {"fetched": today.isoformat(), "boi": {"date": br[0], "rate": br[1]}}

    # unindexed: <=1, 1-5, 5-10, 10-15, 15-20, 20-25, >25 years
    data["fixU"] = averages("mashfix.xls", "הלוואות שניתנו מ-01.03.2013", 8, [7, 6, 5, 4, 3, 2, 1])
    # CPI-indexed: <=5, 5-10, 10-15, 15-20, 20-25, >25 years (keep from 2004)
    data["fixC"] = [r for r in averages("pribmash.xls", "RESULT", 7, [6, 5, 4, 3, 2, 1]) if r[0] >= "2004"]

    anchor = series("BIR_MRTG_99", "BNK_99034_LR_BIR_MRTG_1489", months)[-1]
    margin = series("BIR_MRTG_99", "BNK_99034_LR_BIR_MRTG_1488", months)[-1]
    data["varC"] = {"month": anchor[0][:7], "anchor": round(anchor[1], 3), "margin": round(margin[1], 3)}

    m = (today - datetime.timedelta(days=150)).isoformat()[:7]
    data["infl"] = {
        "y1": latest("ZCM", "EXP_EXP_01Y_BI_MA", m),
        "f12": latest("ZCM", "EXP_EXB_FRW_ZD_01Y_02Y_MA", m),
        "f23": latest("ZCM", "EXP_EXB_FRW_ZD_02Y_03Y_MA", m),
        "f35": latest("ZCM", "EXP_EXB_FRW_ZD_03Y_05Y_MA", m),
        "f510": latest("ZCM", "EXP_EXB_FRW_ZD_05Y_10Y_MA", m),
        "z10": latest("ZCM", "EXP_EXB_ZD_10Y_MA", m),
        "forecasters": latest("ZCM", "EXP_HAZ_MAD_AVG_01Y_MA", m),
    }
    cpi = dict((p[:7], v) for p, v in series("PRI", "CP", f"{today.year - 3}-01"))
    last = max(cpi)
    year_ago = f"{int(last[:4]) - 1}{last[4:]}"
    data["cpi"] = {"month": last, "yoy": round((cpi[last] / cpi[year_ago] - 1) * 100, 2)}

    # refuse to publish stale or absurd data
    assert 0 <= data["boi"]["rate"] < 25
    limit = (today - datetime.timedelta(days=100)).isoformat()
    assert data["fixU"][-1][0] >= limit and data["fixC"][-1][0] >= limit, "average rates are stale"
    assert -3 < data["cpi"]["yoy"] < 15, "CPI change looks wrong (index rebased?)"

    blob = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT, "data.js"), "w", encoding="utf-8") as fh:
        fh.write("window.BOI_DATA=" + blob + ";\n")
    print("ok", data["boi"], data["fixU"][-1][:2], data["fixC"][-1][:2], data["varC"], data["cpi"], len(blob), "bytes")

if __name__ == "__main__":
    main()
