#!/usr/bin/env python3
"""Look on each building's own website for a contact page and a leasing email. Writes website_contacts.json.

    python3 scripts/find_contacts.py     (about a minute; then run refresh_properties.py)
"""
import collections
import html
import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import unquote, urljoin, urlparse

HERE = Path(__file__).resolve().parent
HEADERS = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36", "Accept": "text/html,*/*"}
EMAIL = re.compile(r"[A-Za-z0-9][\w.+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
# Addresses that aren't for renters, plus placeholders left in website templates.
SKIP = re.compile(r"\.(png|jpe?g|gif|svg|webp|js|css)$|sentry|wixpress|example|domain\.|yourname|email@|name@|user@|privacy|webmaster|accessib|ada@|career|jobs?@|hr@|press@|media@|donat|legal|dmca|noreply|no-reply|support@(?!.*apart)|staging|billing|voucher|customer|prevention|bcornell", re.I)
ROLE = re.compile(r"leas|rent|info|hello|^live@|^hi@|manage|mgr|administrator|^pm\b|housing", re.I)
GENERIC = re.compile(r"apartments?|apts?|housing|seattle|tacoma|village|place|court|house|the|www|https?|\W|_")


def fetch(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=10) as res:
            return res.geturl(), res.read(1_500_000).decode("utf8", "replace")
    except Exception:
        return None, ""


def base(url):
    return ".".join((urlparse(url).hostname or "").split(".")[-2:])


def emails(page):
    mailto = [unquote(m) for m in re.findall(r'mailto:([^"\'?&>]+)', page, re.I)]
    visible = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S | re.I)
    found = []
    for t in (*mailto, html.unescape(visible)):
        found += [e.strip(".").lower() for e in EMAIL.findall(t)]
    return [e for e in dict.fromkeys(found) if not SKIP.search(e)]


def contact_link(final, page):
    best = None
    for href, label in re.findall(r'<a\b[^>]*?href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', page, re.S | re.I):
        url = urljoin(final, html.unescape(href.strip())).split("#")[0]
        if not url.startswith("http") or base(url) != base(final) or url.rstrip("/") == final.rstrip("/"):
            continue
        text = " ".join(re.sub(r"<[^>]+>", " ", label).split()).lower()
        path = urlparse(url).path.lower()
        score = 3 * bool(re.search(r"/contact[^/]*/?$", path)) + 2 * text.startswith("contact") + ("contact" in path)
        if score and (best is None or score > best[0]):
            best = (score, url)
    return best and best[1]


def plausible(email, url, names, uses):
    """Keep a building's own address or its leasing office. Drop staff members, head offices and template leftovers."""
    local, domain = email.split("@")
    if uses > 3:
        return False
    local_core, target = GENERIC.sub("", local), GENERIC.sub("", " ".join([url, *names]).lower())
    if any(local_core[i:i + 4] in target for i in range(len(local_core) - 3)):
        return True
    return bool(ROLE.search(email.split("@")[0] + "@")) and (base("http://" + domain) == base(url) or uses > 1)


def look(url):
    final, page = fetch(url)
    if not final:
        return url, {}
    contact, found = contact_link(final, page), emails(page)
    if contact:
        live, more = fetch(contact)
        if not live:
            contact = None
        found = list(dict.fromkeys(emails(more) + found))
    site = re.sub(r"\W|www", "", base(final).split(".")[0])
    found.sort(key=lambda e: (base("http://" + e.split("@")[1]) != base(final), not re.search(r"leas|rent|apart|info|manager|" + re.escape(site), e)))
    return url, {k: v for k, v in (("contact", contact), ("email", found[0] if found else None)) if v}


def main():
    rows = json.loads((HERE.parent / "web/data/properties.json").read_text())
    uses = collections.Counter(r["website"] for r in rows if r["website"])
    with ThreadPoolExecutor(48) as pool:
        out = dict(pool.map(look, sorted(uses)))
    for url, found in out.items():
        if uses[url] > 3:
            found.pop("email", None)  # An owner's general address isn't the building's.
    names = collections.defaultdict(list)
    for r in rows:
        names[r["website"]].append(r["property_name"] or "")
    shared = collections.Counter(f.get("email") for f in out.values())
    for url, found in out.items():
        if "email" in found and not plausible(found["email"], url, names[url], shared[found["email"]]):
            print("Skipped", found.pop("email"), url[:70])
    out = {u: f for u, f in out.items() if f}
    (HERE / "website_contacts.json").write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    print(len(uses), "sites,", sum("contact" in f for f in out.values()), "contact pages,", sum("email" in f for f in out.values()), "emails")


if __name__ == "__main__":
    main()
