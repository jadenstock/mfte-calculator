#!/usr/bin/env python3
"""Rebuild web/data/properties.json and web/data/property_sources.json from the official lists.

    pip install pdfplumber && python3 scripts/refresh_properties.py

Rules: only publish what a source says (never guess a website or phone), skip buildings that are
unfinished, hidden by the city, or past their affordability period, and stop if a list shrinks sharply.
"""
import datetime as dt
import io
import json
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pdfplumber

DATA = Path(__file__).resolve().parent.parent / "web" / "data"
SEATTLE = "https://services.arcgis.com/ZOyb2t4B0UYuYNYH/arcgis/rest/services/GIS_Renters_Map_Update_202605/FeatureServer/1"
# The 2025 map is the last one with an AMI for each unit size. Used only to add that detail.
SEATTLE_2025 = "https://services.arcgis.com/ZOyb2t4B0UYuYNYH/arcgis/rest/services/GIS_Renters_Map_Affordable_Units_Q2_25/FeatureServer/0"
TACOMA = "https://services3.arcgis.com/SCwJH1pD8WSn5T5y/arcgis/rest/services/MultiFamilyTaxExemptProjects/FeatureServer/0"
PIERCE = "https://services2.arcgis.com/1UvBaQ5y1ubjUPmd/arcgis/rest/services/Pierce_County_Affordable_Housing_(View)/FeatureServer/0"
ARCH_PAGE = "https://www.archhousing.org/affordable-apartment-list"
MANUAL = Path(__file__).resolve().parent / "manual_properties.json"  # lists that can't be downloaded by script
PHONE = re.compile(r"\(?(\d{3})\)?[-. /]*(\d{3})[-. ]*(\d{4})(?!\d)")
from locate import add_locations

BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36"
YEAR = dt.date.today().year


def fetch(url, **params):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    return urllib.request.urlopen(req, timeout=40).read()


def arcgis(url):
    """All rows of a map layer, plus the date its data last changed."""
    info = json.loads(fetch(url, f="json"))
    edited = info["editingInfo"].get("dataLastEditDate") or info["editingInfo"]["lastEditDate"]
    rows = []
    while True:
        page = json.loads(fetch(url + "/query", f="json", where="1=1", outFields="*", returnGeometry="false",
                                resultOffset=len(rows), resultRecordCount=1000))
        rows += [f["attributes"] for f in page["features"]]
        if not page["features"] or not page.get("exceededTransferLimit"):
            return rows, dt.datetime.fromtimestamp(edited / 1000, dt.timezone.utc).date().isoformat()


def text(value):
    value = re.sub(r"\s+", " ", str(value or "")).strip()
    return None if value.lower() in ("", "n/a", "na", "none", "null") else value


def phone(value):
    m = PHONE.search(str(value or ""))
    return "-".join(m.groups()) if m else None


def website(value):
    value = re.split(r"\s|%20", text(value) or "")[0]  # Some lists run an email into the link.
    if not value:
        return None
    if not value.startswith("http"):
        value = "https://" + value
    return value if "." in urllib.parse.urlparse(value).netloc else None


def key(value):
    value = (value or "").lower().split(",")[0]
    value = re.sub(r"\b(street|st|avenue|ave|way|place|pl|road|rd|boulevard|blvd|drive|dr|court|ct|lane|ln)\b\.?", "", value)
    value = re.sub(r"\bsouth\b", "s", re.sub(r"\bnorth\b", "n", value))
    return re.sub(r"[^a-z0-9]", "", value)


def percents(value):
    """'30-60%' or '30% 60%' -> [30, 60]. Ignores anything that isn't a believable AMI level."""
    return sorted({int(n) for n in re.findall(r"\d+", str(value or "")) if 20 <= int(n) <= 120})


def row(**kw):
    base = dict(region=None, county=None, program=None, property_name=None, address=None, website=None, phone=None, email=None,
                affordable_units=None, ami_percent=None, ami_label=None, bedrooms=None, ami_by_bedroom=None,
                expiration_year=None)
    base.update(kw)
    return base


def seattle():
    rows, date = arcgis(SEATTLE)
    old = {key(r["Building_Name"]): r for r in arcgis(SEATTLE_2025)[0]}
    out = []
    for r in rows:
        year = int(r["Expiration_Date"]) if str(r["Expiration_Date"]).isdigit() else None
        if r["Map_Display"] != "TRUE" or (year and year < YEAR):
            continue
        ami = percents(r["AMIs"])
        beds = [n for n, cols in enumerate((("Micro_Units", "Studio_Units"), ("One_Bedrooms",), ("Two_Bedrooms",), ("Three_Bedrooms",)))
                if any(r[c] == "Yes" for c in cols)]
        by_bed = {}
        prev = old.get(key(r["Building_Name"]))
        if prev and ami:
            for n, col in enumerate(("Studio_Unit_AMI", "One_Bedroom_AMI", "Two_Bedroom_AMI", "Three_Bedroom_AMI")):
                found = percents(prev[col]) or (percents(prev["Micro_Units_AMI"]) if n == 0 else [])
                if n in beds and len(found) == 1 and ami[0] <= found[0] <= ami[-1]:
                    by_bed[str(n)] = found[0]
        out.append(row(
            region="Seattle", county="King",
            program="Fully affordable building" if r["Program"] == "Fully Affordable" else "Seattle incentive programs (MFTE/MHA/IZ)",
            property_name=text(r["Building_Name"]), address=text(r["Address"]), website=website(r["Website"]),
            phone=phone(r["Phone_Number"]), affordable_units=r["Total_Income_Restricted_Units"],
            ami_percent=ami[-1] if ami else None, ami_label=text(r["AMIs"]) if ami else None,
            bedrooms=beds or None, ami_by_bedroom=by_bed or None, expiration_year=year))
    return out, date


def arch():
    page = fetch(ARCH_PAGE).decode("utf-8", "replace")
    links = [h for h in re.findall(r'href="([^"]+\.pdf)"', page) if re.search(r"apt-list", h, re.I)]
    if len(links) != 1:
        sys.exit(f"ARCH: expected one apartment list PDF, found {links}")
    out, city = [], None
    with pdfplumber.open(io.BytesIO(fetch(urllib.parse.urljoin(ARCH_PAGE, links[0])))) as pdf:
        m = re.search(r"Version (\d+)/(\d+)/(\d+)", "\n".join(p.extract_text() for p in pdf.pages))
        date = dt.date(2000 + int(m[3]) % 100, int(m[1]), int(m[2])).isoformat()
        for page in pdf.pages[1:]:
            urls = [(h["top"], h["bottom"], h["uri"]) for h in page.hyperlinks if str(h.get("uri", "")).startswith("http")]
            current = None
            for table in page.find_tables():
                for tr, cells in zip(table.rows, table.extract()):
                    cells = [c.strip() for c in cells if c and c.strip()]
                    joined = " ".join(cells)
                    if "Unit Types" in joined or "Apartment Contact" in joined:
                        city, current = cells[0].split("\n")[0].removesuffix(" Apartment"), None
                        continue
                    bands = [c for c in cells[1:] if re.fullmatch(r"(\d+%\s*)+|N/A", c)]
                    if bands and len(cells) >= 3:
                        rest = cells[cells.index(bands[0]) + 1:]
                        ami = percents(bands[0])
                        current = dict(name=text(cells[0]), ami=ami, beds=rest[0], contact=[], url=None, city=city)
                        out.append(current)
                        rest = rest[1:]
                    elif current:
                        rest = cells
                    else:
                        continue
                    current["contact"] += "\n".join(rest).split("\n")
                    if not current["url"]:
                        current["url"] = next((u for top, bottom, u in urls if tr.bbox[1] - 1 <= (top + bottom) / 2 <= tr.bbox[3] + 1), None)
    rows = []
    for r in out:
        beds = {int(n) for n in re.findall(r"(\d)\s*(?=\s*br)", r["beds"])}
        if re.search(r"studio", r["beds"], re.I):
            beds.add(0)
        address = text(r["contact"][0]) if r["contact"] and re.match(r"\d", r["contact"][0]) and not PHONE.match(r["contact"][0]) else None
        rows.append(row(
            region="East King County (ARCH)", county="King", program="ARCH Rental Program", property_name=r["name"],
            address=f"{address}, {r['city']}" if address else r["city"], website=website(r["url"]),
            phone=next((p for p in map(phone, r["contact"][1 if address else 0:]) if p), None),
            email=next((m for m in re.findall(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", " ".join(r["contact"])) if "staging" not in m), None),
            ami_percent=r["ami"][-1] if r["ami"] else None, ami_label=", ".join(f"{a}%" for a in r["ami"]) or None,
            bedrooms=sorted(beds) or None))
    return rows, date


def pierce():
    rows, date = arcgis(PIERCE)
    return [row(region="Tacoma" if text(r["City"]) == "Tacoma" else "Pierce County", county="Pierce",
                program="Income-restricted housing", property_name=text(r["Name"]),
                address=f"{text(r['Address'])}, {text(r['City'])}", website=website(r["Website"]),
                phone=phone(r["PhoneNumber"]), affordable_units=r["NumberRestrictedUnits"]) for r in rows], date


def tacoma():
    rows, date = arcgis(TACOMA)
    out = {}
    for r in rows:
        years = [int(y) for y in re.findall(r"20\d\d", str(r["exempt_range"] or ""))]
        year = years[-1] if years else None
        # No end date usually means the building isn't finished, so it isn't something to rent yet.
        if not r["no_affordable_units"] or r["exemption_type"] == "Under Construction" or not year or year < YEAR:
            continue
        ami = percents(r["ami_percent"])
        address, name = text(r["project_address"]), text(r["project_title"])
        beds = [n for n, c in enumerate(("affordable_studio", "affordable_one_bed", "affordable_two_bed", "affordable_three_bed")) if r[c]]
        out[key(address)] = row(
            region="Tacoma", county="Pierce", program="Tacoma MFTE", property_name=name, address=address,
            affordable_units=r["no_affordable_units"], ami_percent=ami[-1] if ami else None,
            ami_label=f"{ami[-1]}%" if ami else None, bedrooms=beds or None, expiration_year=year)
    return list(out.values()), date


def drop_dead_websites(rows):
    """Remove links that lead nowhere useful: dead domains, missing pages, or a company's general listings page.

    Sites that block scripts or time out are kept, because they usually work in a browser. The phone number stays.
    """
    def exists(host):
        for _ in range(2):
            try:
                return bool(socket.getaddrinfo(host, 443))
            except OSError:
                pass
        return False

    def broken(url):
        req = urllib.request.Request(url, headers={"User-Agent": BROWSER, "Accept": "text/html,*/*"})
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                return res.geturl() != url and bool(re.search(r"/(homes-for-rent|vacancies)/?$", res.geturl()))
        except urllib.error.HTTPError as err:
            return err.code in (404, 410)
        except Exception:
            return False

    hosts = sorted({urllib.parse.urlparse(r["website"]).hostname for r in rows if r["website"]})
    with ThreadPoolExecutor(40) as pool:
        dead = {h for h, ok in zip(hosts, pool.map(exists, hosts)) if not ok}
        if len(dead) > 0.1 * len(hosts):
            sys.exit("Too many websites look dead. Check your internet connection.")
        urls = sorted({r["website"] for r in rows if r["website"]})
        bad = {u for u, b in zip(urls, pool.map(broken, urls)) if b}
    contacts = json.loads((Path(__file__).resolve().parent / "website_contacts.json").read_text())
    for r in rows:
        found = contacts.get(r["website"], {})
        r["email"] = r.get("email") or found.get("email")
        r["contact_page"] = found.get("contact")
    if len(bad) > 0.1 * len(urls):
        sys.exit(f"{len(bad)} links look broken, which is too many to be real. Check before publishing.")
    for r in rows:
        if r["website"] and (r["website"] in bad or urllib.parse.urlparse(r["website"]).hostname in dead):
            print(f"Dropped dead link: {r['property_name']} {r['website']}")
            r["website"] = None


def main():
    lists = {}
    sources = []
    old = {s["id"]: s for s in json.loads((DATA / "property_sources.json").read_text())} if (DATA / "property_sources.json").exists() else {}

    def add(id_, name, url, result):
        rows, date = result
        if id_ in old and len(rows) < 0.7 * old[id_]["count"]:
            sys.exit(f"{name}: only {len(rows)} rows, was {old[id_]['count']}. Check the source before publishing.")
        lists[id_] = rows
        sources.append(dict(id=id_, name=name, url=url, updated=date, checked=dt.date.today().isoformat(), count=len(rows)))
        print(f"{name}: {len(rows)} properties, updated {date}")

    add("seattle", "Seattle affordable rentals", "https://www.seattle.gov/housing/renters/find-housing", seattle())
    add("arch", "East King County (ARCH) apartment list", ARCH_PAGE, arch())
    add("tacoma", "Tacoma MFTE projects", "https://www.arcgis.com/home/item.html?id=9ca18e2a629947a395ab67d2a6f6a5de", tacoma())
    add("pierce", "Pierce County affordable housing", PIERCE.rsplit("/", 1)[0], pierce())
    for m in json.loads(MANUAL.read_text()) if MANUAL.exists() else []:
        add(m["id"], m["name"], m["url"], ([row(**r) for r in m["rows"]], m["updated"]))
        sources[-1]["checked"] = m["checked"]

    # A building on both Pierce lists: keep the MFTE entry and take the county's contact details.
    county = {key(r["address"]): r for r in lists["pierce"]}
    for r in lists["tacoma"]:
        match = county.get(key(r["address"]))
        if match:
            r["website"], r["phone"] = match["website"], match["phone"]
            r["property_name"] = match["property_name"]
            lists["pierce"].remove(match)

    rows = [r for group in lists.values() for r in group]
    drop_dead_websites(rows)
    add_locations(rows)
    (DATA / "properties.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False) + "\n")
    (DATA / "property_sources.json").write_text(json.dumps(sources, indent=2, ensure_ascii=False) + "\n")
    print(f"Total {len(rows)}")


if __name__ == "__main__":
    main()
