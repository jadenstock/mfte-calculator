#!/usr/bin/env python3
"""Turn Shoreline's "Affordable Housing Opportunities" brochure (.docx) into manual_properties.json. macOS only.

    python3 scripts/import_shoreline.py ~/Downloads/brochure.docx

The city's site blocks scripts, so download it in a browser from the link in URL. Then run refresh_properties.py.
"""
import datetime as dt
import json
import re
import subprocess
import sys
from pathlib import Path

URL = "https://www.shorelinewa.gov/business/property-tax-exemption-pte-program"
PHONE = re.compile(r"\d{3}-\d{3}-\d{4}")
# Filled only through the county's homeless services referral system, so renters can't apply directly.
REFERRAL_ONLY = {"St. Margaret’s Place"}

doc = subprocess.run(["textutil", "-convert", "txt", "-stdout", sys.argv[1]], capture_output=True, text=True, check=True).stdout
lines = [re.sub(r"\s+", " ", l).strip() for l in doc.replace("\u2028", "\n").split("\n")]
m = re.search(r"Updated: (\d+)/(\d+)/(\d+)", doc)
updated = dt.date(int(m[3]), int(m[1]), int(m[2])).isoformat()


def entries(start, end, ncols):
    """Yield (text lines, numbers) for each table row between two headings."""
    a = next(i for i, l in enumerate(lines) if l.startswith(start))
    b = next(i for i, l in enumerate(lines) if i > a and l.startswith(end))
    label, nums = [], []
    for l in lines[a + 1:b]:
        if re.fullmatch(r"\d+", l):
            nums.append(int(l))
            if len(nums) == ncols:
                yield label, nums
                label, nums = [], []
        elif l:
            if nums:  # Some rows leave the unit sizes blank.
                assert ncols == 8 and len(nums) == 4, f"Row cut short near {l!r}"
                yield label, nums + [0] * 4
                label, nums = [], []
            label.append(l)


def build(start, end, ncols, program, ami=None):
    for label, nums in entries(start, end, ncols):
        while any(re.search(r"Apts$|^Property Name$|AMI$|^Affordability|^PRIVATELY|^Contact Property|^Income Elig|^Rents are|individually|unit", l) for l in label[:1]):
            label = label[1:]
        name = label[0].rstrip("* ")
        rest = " ".join(label[1:])
        units = nums if ami else nums[4:]
        if name in REFERRAL_ONLY:
            continue
        bands = [ami] if ami else [b for b, n in zip((50, 60, 70, 80), nums) if n]
        address = re.split(r",? *\d{3}-\d{3}-\d{4}| \S+@", " " + rest)[0].strip(" ,") or name
        phone = PHONE.search(rest)
        email = re.search(r"\S+@\S+\.\w+", rest)
        yield dict(region="Shoreline", county="King",
                   program="Shoreline MFTE" if label[0].endswith("*") else program,
                   property_name=name, address=address, phone=phone[0] if phone else None, email=email[0] if email else None,
                   affordable_units=sum(units) if ami else sum(nums[:4]),
                   ami_percent=bands[-1], ami_label=("Up to 80%" if ami else ", ".join(f"{b}%" for b in bands)),
                   bedrooms=[i for i, n in enumerate(units) if n] or None)


kcha = "King County Housing Authority"
rows = [
    *build("AFFORDABLE HOUSING FOR FAMILIES AND INDIVIDUALS", "AFFORDABLE HOUSING FOR SENIORS", 6, kcha, 80),
    *build("AFFORDABLE HOUSING FOR SENIORS", "Subsidized, Privately Managed", 2, f"{kcha} (seniors, people with disabilities)", 80),
    *build("PRIVATELY MANAGED PROPERTIES", "Note: Compass", 5, "Subsidized housing", 50),
    *build("OTHER RENT- AND INCOME-RESTRICTED PROPERTIES", "Please follow these steps", 8, "Income-restricted housing"),
]
for r in rows:
    if r["program"] == "Subsidized housing":
        r["ami_label"] = "30-50%"
out = [dict(id="shoreline", name="Shoreline affordable housing brochure", url=URL, updated=updated,
            checked=dt.date.today().isoformat(), rows=rows)]
Path(__file__).with_name("manual_properties.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
print(len(rows), "properties, updated", updated)
