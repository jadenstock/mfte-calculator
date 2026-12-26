"""Finds map coordinates for addresses. Results are saved in locations.json, so only new addresses are looked up."""
import csv
import io
import json
import re
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

CACHE = Path(__file__).with_name("locations.json")
CENSUS = "https://geocoding.geo.census.gov/geocoder/locations/addressbatch"
CITY = {"Seattle": "Seattle", "Tacoma": "Tacoma", "Shoreline": "Shoreline"}
WEST, SOUTH, EAST, NORTH = -122.9, 46.7, -121.3, 48.3


def split(address, region):
    parts = [p.strip() for p in re.sub(r",?\s*WA\b.*$", "", address, flags=re.I).split(",")]
    return parts[0], (parts[-1] if len(parts) > 1 else CITY.get(region, ""))


def census(todo):
    out = io.StringIO()
    writer = csv.writer(out)
    for i, (address, region) in enumerate(todo):
        writer.writerow([i, *split(address, region), "WA", ""])
    mark = uuid.uuid4().hex
    body = (f'--{mark}\r\nContent-Disposition: form-data; name="benchmark"\r\n\r\nPublic_AR_Current\r\n'
            f'--{mark}\r\nContent-Disposition: form-data; name="addressFile"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n'
            f"{out.getvalue()}\r\n--{mark}--\r\n").encode()
    req = urllib.request.Request(CENSUS, body, {"Content-Type": f"multipart/form-data; boundary={mark}"})
    with urllib.request.urlopen(req, timeout=90) as res:
        for r in csv.reader(io.StringIO(res.read().decode())):
            if r[2] == "Match":
                lon, lat = map(float, r[5].split(","))
                yield todo[int(r[0])], (lat, lon)


def openstreetmap(address, region):
    street, city = split(address, region)
    query = urllib.parse.urlencode(dict(street=street, city=city, state="Washington", format="json", limit=1,
                                        viewbox=f"{WEST},{NORTH},{EAST},{SOUTH}", bounded=1))
    req = urllib.request.Request("https://nominatim.openstreetmap.org/search?" + query, headers={"User-Agent": "address-lookup-script/1.0"})
    with urllib.request.urlopen(req, timeout=15) as res:
        found = json.load(res)
    # A match on the street alone would put the pin blocks away.
    return (float(found[0]["lat"]), float(found[0]["lon"])) if found and found[0].get("addresstype") != "road" else None


def add_locations(rows):
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    todo = list(dict.fromkeys((r["address"], r["region"]) for r in rows if r["address"] and r["address"] not in cache))
    if todo:
        for (address, _), spot in census(todo):
            cache[address] = spot
        for address, region in todo:
            if address not in cache:
                try:
                    cache[address] = openstreetmap(address, region)
                except Exception as err:
                    print("Lookup failed:", address, err)
                time.sleep(1.1)  # Their limit is one lookup a second.
    for r in rows:
        spot = cache.get(r["address"])
        ok = spot and SOUTH < spot[0] < NORTH and WEST < spot[1] < EAST
        r["lat"], r["lon"] = (round(spot[0], 5), round(spot[1], 5)) if ok else (None, None)
    CACHE.write_text(json.dumps(cache, indent=0, sort_keys=True, ensure_ascii=False) + "\n")
    missing = [r["property_name"] or r["address"] for r in rows if r["lat"] is None]
    print(f"Not on the map ({len(missing)}): {', '.join(map(str, missing))}")
