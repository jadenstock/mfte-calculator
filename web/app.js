const dataStatus = document.getElementById('dataStatus');
const householdInput = document.getElementById('household');
const incomeInput = document.getElementById('income');
const bedroomsSelect = document.getElementById('bedrooms');
const recalcBtn = document.getElementById('recalc');
const themeToggleBtn = document.getElementById('themeToggle');
const incomeTableBody = document.querySelector('#incomeTable tbody');
const rentTableBody = document.querySelector('#rentTable tbody');
const propertyTableBody = document.querySelector('#propertyTable tbody');
const propertyStatus = document.getElementById('propertyStatus');
const propertyDates = document.getElementById('propertyDates');
const propertyArea = document.getElementById('propertyArea');
const propertyFreshnessList = document.getElementById('propertyFreshnessList');
const propertyShowAllBtn = document.getElementById('propertyShowAll');
const feedbackForm = document.getElementById('feedbackForm');
const feedbackText = document.getElementById('feedbackText');
const feedbackEmail = document.getElementById('feedbackEmail');
const feedbackBotcheck = document.getElementById('feedbackBotcheck');
const feedbackSubmit = document.getElementById('feedbackSubmit');
const feedbackStatus = document.getElementById('feedbackStatus');
const freshnessSummary = document.getElementById('freshnessSummary');
const freshnessList = document.getElementById('freshnessList');
const helpfulYesBtn = document.getElementById('helpfulYes');
const helpfulNoBtn = document.getElementById('helpfulNo');
const helpfulStatus = document.getElementById('helpfulStatus');
const HELPFUL_VOTE_KEY = 'mfte_helpful_vote';

let limits = [];
let properties = [];
let currentPropertyMatches = [];
let currentEligibility = new Map();
let websiteUses = new Map(); // How many buildings share each link. A widely shared one is the owner's general page.
let showAllProperties = false;
const FORM_ENDPOINT = 'https://api.web3forms.com/submit';
const PROGRAM_URLS = {
  'Seattle Office of Housing': 'https://www.seattle.gov/housing/renters/find-housing',
  'ARCH Rental Program': 'https://www.archhousing.org/rental-program',
  'Pierce County Tax Credit': 'https://www.huduser.gov/portal/datasets/mtsp.html',
  HASCO: 'https://hasco.org/applicants/info-on-eligibility/',
  'HUD AMI Baseline': 'https://www.huduser.gov/portal/datasets/il.html',
};
// Where each area's income limits are published, for citing in draft messages. Check these when limits.json is updated.
const AMI_SOURCES = {
  Seattle: ['the Seattle Office of Housing', 'https://www.seattle.gov/housing/property-managers/income-and-rent-limits'],
  'East King County (ARCH)': ['ARCH', 'https://www.archhousing.org/s/ARCHRentLimitsRedesigned5-22-26-ktcr.pdf'],
  'Pierce County': ['HUD', 'https://www.huduser.gov/portal/datasets/mtsp.html'],
};
const siteConfig = window.SITE_CONFIG || {};
const pendingEvents = [];
let trackingReady = false;

// Page views and events go to GoatCounter. It counts each event name once per visit.
// Never put what people type (income, household size) in an event name.
function initTracking() {
  if (!siteConfig.goatcounterUrl) return;
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://gc.zgo.at/count.js';
  script.dataset.goatcounter = siteConfig.goatcounterUrl;
  script.addEventListener('load', () => {
    trackingReady = true;
    pendingEvents.splice(0).forEach(track);
  });
  document.head.appendChild(script);
}

function track(name) {
  if (!siteConfig.goatcounterUrl) return;
  if (!trackingReady) {
    pendingEvents.push(name);
    return;
  }
  window.goatcounter.count({ path: name, title: name, event: true });
}

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('theme', theme);
  themeToggleBtn.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
}

function initTheme() {
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme === 'dark' || savedTheme === 'light') {
    setTheme(savedTheme);
    return;
  }
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  setTheme(prefersDark ? 'dark' : 'light');
}

function displayProgramName(program) {
  if (program === 'Seattle Office of Housing') return 'Seattle MFTE / Office of Housing';
  if (program === 'ARCH Rental Program') return 'ARCH (East King) Rental Program';
  return program;
}

function programHint(program) {
  if (program === 'ARCH Rental Program') return 'East King County cities (Bellevue, Redmond, Kirkland, etc.)';
  if (program === 'Seattle Office of Housing') return 'Includes Seattle MFTE and related OH-regulated limits';
  return '';
}

function toNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(String(val).replace(/[^\d.-]/g, ''));
  return Number.isFinite(num) ? num : null;
}

function groupBy(list, keyFn) {
  const map = new Map();
  list.forEach((item) => {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  });
  return map;
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2;
  return sorted[mid];
}

function inferAmi100(rows) {
  const inferred = rows
    .filter((row) => Number.isFinite(Number(row.ami_percent)) && Number(row.ami_percent) > 0)
    .map((row) => (Number(row.income_limit) * 100) / Number(row.ami_percent))
    .filter((val) => Number.isFinite(val) && val > 0);
  const med = median(inferred);
  return med ? Math.round(med) : null;
}

function money(val) {
  return `$${Number(val).toLocaleString()}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeHttpUrl(value) {
  if (!value) return null;
  try {
    const parsed = new URL(String(value), window.location.origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch (err) {
    return null;
  }
}

function normalizePhoneForTel(value) {
  const cleaned = String(value ?? '').replace(/[^\d+]/g, '');
  if (!cleaned) return null;
  return cleaned.slice(0, 24);
}

function getInput() {
  return {
    household: Number(householdInput.value || 1),
    income: Number(incomeInput.value || 0),
    bedrooms: Number(bedroomsSelect.value || 0),
  };
}

function buildMatches() {
  const { household, income, bedrooms } = getInput();

  const incomeRows = limits
    .filter((row) => row.limit_type === 'income')
    .filter((row) => Number(row.household_size) === household);

  const rentRows = limits
    .filter((row) => row.limit_type === 'rent')
    .filter((row) => Number(row.bedroom_count) === bedrooms);

  const byRegion = groupBy(incomeRows, (row) => row.region);
  const programMatches = [];
  const regionSummaries = [];

  byRegion.forEach((regionRows, region) => {
    const regionAmi100 = inferAmi100(regionRows);
    const regionAmiPct = regionAmi100 ? Math.round((income / regionAmi100) * 100) : null;

    const byProgram = groupBy(regionRows, (row) => row.program);
    const eligiblePrograms = [];
    const regionRentCandidates = [];

    byProgram.forEach((programRows, program) => {
      const amiRows = programRows
        .filter((row) => Number.isFinite(Number(row.ami_percent)))
        .sort((a, b) => Number(a.ami_percent) - Number(b.ami_percent));
      const capRows = programRows.filter((row) => !Number.isFinite(Number(row.ami_percent)));

      const directEligibleBand = amiRows
        .filter((row) => income <= Number(row.income_limit))
        .map((row) => Number(row.ami_percent))
        .sort((a, b) => a - b)[0] ?? null;

      const capEligible = capRows.some((row) => income <= Number(row.income_limit));
      const eligible = directEligibleBand !== null || capEligible;
      if (!eligible) return;

      const qualifyingBand = directEligibleBand;
      eligiblePrograms.push(program);

      let rentCap = null;
      if (qualifyingBand !== null) {
        const rentMatch = rentRows.find(
          (r) => r.region === region && r.program === program && Number(r.ami_percent) === Number(qualifyingBand)
        );
        if (rentMatch) {
          rentCap = Number(rentMatch.income_limit);
          regionRentCandidates.push(rentCap);
        }
      }

      programMatches.push({
        region,
        program,
        programLabel: displayProgramName(program),
        hint: programHint(program),
        programUrl: PROGRAM_URLS[program] || null,
        regionAmiPct,
        qualifyingBand,
        capEligible,
        rentCap,
      });
    });

    const eligible = eligiblePrograms.length > 0;
    const uniquePrograms = [...new Set(eligiblePrograms)]
      .map((p) => displayProgramName(p))
      .sort((a, b) => a.localeCompare(b));

    let expectedRent = 'N/A';
    if (regionRentCandidates.length === 1) {
      expectedRent = money(regionRentCandidates[0]);
    } else if (regionRentCandidates.length > 1) {
      const minRent = Math.min(...regionRentCandidates);
      const maxRent = Math.max(...regionRentCandidates);
      expectedRent = `${money(minRent)} - ${money(maxRent)}`;
    }

    regionSummaries.push({
      region,
      regionAmiPct,
      eligible,
      programList: uniquePrograms,
      expectedRent,
    });
  });

  regionSummaries.sort((a, b) => a.region.localeCompare(b.region));
  programMatches.sort((a, b) => a.region.localeCompare(b.region) || a.program.localeCompare(b.program));

  const eligibilityByRegion = new Map(regionSummaries.map((row) => [row.region, row]));
  return { regionSummaries, programMatches, eligibilityByRegion };
}

function renderRegionSummary(rows) {
  incomeTableBody.innerHTML = '';
  if (!rows.length) {
    incomeTableBody.innerHTML =
      '<tr class="empty-row"><td colspan="5">No regional data available for this household size.</td></tr>';
    return;
  }

  rows.forEach((row) => {
    const tr = document.createElement('tr');
    const safeRegion = escapeHtml(row.region);
    const safePrograms = row.programList.length ? row.programList.map((p) => escapeHtml(p)).join(', ') : 'None';
    const safeRent = row.eligible ? escapeHtml(row.expectedRent) : 'N/A';
    tr.innerHTML = `
      <td data-label="Region">${safeRegion}</td>
      <td data-label="Your % of AMI">${row.regionAmiPct !== null ? `${row.regionAmiPct}%` : 'N/A'}</td>
      <td data-label="Low-Income Eligible" class="${row.eligible ? 'eligible' : 'ineligible'}">${row.eligible ? 'Yes' : 'No'}</td>
      <td data-label="Programs You Qualify For">${safePrograms}</td>
      <td data-label="Expected Max Rent">${safeRent}</td>
    `;
    incomeTableBody.appendChild(tr);
  });
}

function renderProgramMatches(rows) {
  rentTableBody.innerHTML = '';
  if (!rows.length) {
    rentTableBody.innerHTML =
      '<tr class="empty-row"><td colspan="6">No current program matches for this input.</td></tr>';
    return;
  }

  rows.forEach((row) => {
    const tr = document.createElement('tr');
    const bandText = row.qualifyingBand !== null
      ? `${row.qualifyingBand}% AMI`
      : row.capEligible
      ? 'Income cap'
      : 'N/A';
    const safeProgramUrl = normalizeHttpUrl(row.programUrl);
    const linkHtml = safeProgramUrl
      ? `<a href="${escapeHtml(safeProgramUrl)}" target="_blank" rel="noopener noreferrer">Open</a>`
      : 'N/A';
    tr.innerHTML = `
      <td data-label="Region">${escapeHtml(row.region)}</td>
      <td data-label="Program" title=\"${escapeHtml(row.hint)}\">${escapeHtml(row.programLabel)}</td>
      <td data-label="Your % of AMI">${row.regionAmiPct !== null ? `${row.regionAmiPct}%` : 'N/A'}</td>
      <td data-label="Qualifying Band">${bandText}</td>
      <td data-label="Rent Cap">${row.rentCap !== null ? money(row.rentCap) : 'N/A'}</td>
      <td data-label="Link">${linkHtml}</td>
    `;
    rentTableBody.appendChild(tr);
  });
}

function resolveEligibilityRegion(propertyRegion, county, eligibilityByRegion) {
  if (eligibilityByRegion.has(propertyRegion)) return propertyRegion;
  if (propertyRegion === 'Tacoma' && eligibilityByRegion.has('Pierce County')) return 'Pierce County';
  if (propertyRegion === 'Bellevue' && eligibilityByRegion.has('East King County')) return 'East King County';
  if (county === 'Pierce' && eligibilityByRegion.has('Pierce County')) return 'Pierce County';
  if (county === 'King' && eligibilityByRegion.has('Seattle')) return 'Seattle';
  return null;
}

const AREA_ORDER = ['Seattle', 'Shoreline', 'East King County (ARCH)', 'Tacoma', 'Pierce County'];

function buildPropertyMatches(eligibilityByRegion) {
  const { bedrooms } = getInput();
  const thisYear = new Date().getFullYear();
  return properties
    .filter((row) => {
      const eligibilityRegion = resolveEligibilityRegion(row.region, row.county, eligibilityByRegion);
      const regionRow = eligibilityRegion ? eligibilityByRegion.get(eligibilityRegion) : null;
      if (!regionRow || !regionRow.eligible) return false;
      if (row.ami_percent !== null && regionRow.regionAmiPct !== null && regionRow.regionAmiPct > row.ami_percent) return false;
      if (row.bedrooms && !row.bedrooms.includes(bedrooms)) return false;
      return !row.expiration_year || row.expiration_year >= thisYear;
    })
    .sort(
      (a, b) =>
        AREA_ORDER.indexOf(a.region) - AREA_ORDER.indexOf(b.region) ||
        (Number(b.affordable_units) || 0) - (Number(a.affordable_units) || 0) ||
        String(a.property_name).localeCompare(String(b.property_name))
    );
}

function incomeLimitLabel(row, bedrooms) {
  const exact = row.ami_by_bedroom ? row.ami_by_bedroom[bedrooms] : null;
  return exact ? `${exact}%` : row.ami_label || 'Ask building';
}

function renderAreaOptions() {
  const selected = propertyArea.value;
  const counts = new Map();
  currentPropertyMatches.forEach((row) => counts.set(row.region, (counts.get(row.region) || 0) + 1));
  propertyArea.innerHTML = [`<option value="">All areas (${currentPropertyMatches.length})</option>`]
    .concat([...counts].map(([area, n]) => `<option value="${escapeHtml(area)}">${escapeHtml(area)} (${n})</option>`))
    .join('');
  propertyArea.value = counts.has(selected) ? selected : '';
}

// Lets a building's own analytics show that we sent the visitor. Agencies and nonprofits (.gov, .org) are left alone.
function withSource(link) {
  const url = new URL(link);
  if (/\.(gov|org)$/.test(url.hostname) || url.searchParams.has('utm_source')) return link;
  url.searchParams.set('utm_source', 'mftecalculator');
  return url.href;
}

function searchLink(row) {
  const query = [row.property_name, row.address, `${row.county} County WA apartments`].filter(Boolean).join(' ');
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

function contactLinks(row) {
  const contactParts = [];
  const safeWebsite = normalizeHttpUrl(row.website);
  if (safeWebsite) {
    contactParts.push(`<a data-track="property-contact" href="${escapeHtml(withSource(safeWebsite))}" target="_blank" rel="noopener">${websiteUses.get(row.website) > 3 ? "Owner's site" : 'Website'}</a>`);
  } else {
    contactParts.push(`<a data-track="property-contact" href="${searchLink(row)}" target="_blank" rel="noopener noreferrer">Look up</a>`);
  }
  const safePhoneTel = normalizePhoneForTel(row.phone);
  if (safePhoneTel) {
    contactParts.push(`<a data-track="property-contact" href="tel:${encodeURIComponent(safePhoneTel)}">${escapeHtml(row.phone)}</a>`);
  }
  contactParts.push(`<button type="button" class="link-button" data-message="${properties.indexOf(row)}">Draft a message</button>`);
  return contactParts.join('<br>');
}

// The map library loads only once someone scrolls near the map.
const mapElement = document.getElementById('propertyMap');
const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet';
const CLUSTER = 'https://unpkg.com/leaflet.markercluster@1.5.3/dist/';
let map = null;
let mapPins = null;

function loadAsset(url, integrity) {
  return new Promise((resolve, reject) => {
    const css = url.endsWith('.css');
    const el = document.createElement(css ? 'link' : 'script');
    if (css) el.rel = 'stylesheet';
    el[css ? 'href' : 'src'] = url;
    el.integrity = `sha384-${integrity}`;
    el.crossOrigin = '';
    el.onload = resolve;
    el.onerror = reject;
    document.head.appendChild(el);
  });
}

async function startMap() {
  try {
    await Promise.all([
      loadAsset(`${LEAFLET}.css`, 'sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H'),
      loadAsset(`${CLUSTER}MarkerCluster.css`, 'pmjIAcz2bAn0xukfxADbZIb3t8oRT9Sv0rvO+BR5Csr6Dhqq+nZs59P0pPKQJkEV'),
      loadAsset(`${LEAFLET}.js`, 'cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH'),
    ]);
    await loadAsset(`${CLUSTER}leaflet.markercluster.js`, 'eXVCORTRlv4FUUgS/xmOyr66XBVraen8ATNLMESp92FKXLAMiKkerixTiBvXriZr');
  } catch {
    mapElement.hidden = true;
    document.getElementById('mapStatus').textContent = "The map couldn't load. The list below still works.";
    return;
  }
  map = L.map(mapElement, { scrollWheelZoom: false }).setView([47.6, -122.3], 10);
  map.on('click', () => map.scrollWheelZoom.enable());
  mapElement.addEventListener('mouseleave', () => map.scrollWheelZoom.disable());
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  mapPins = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 45,
    iconCreateFunction: (cluster) => L.divIcon({ html: cluster.getChildCount(), className: 'map-cluster', iconSize: [36, 36] }),
  }).addTo(map);
  mapPins.on('click', () => track('map-used'));
  renderMap();
}

function renderMap() {
  if (!map) return;
  const rows = propertyArea.value
    ? currentPropertyMatches.filter((row) => row.region === propertyArea.value)
    : currentPropertyMatches;
  const located = rows.filter((row) => row.lat);
  const { bedrooms } = getInput();
  mapPins.clearLayers();
  mapPins.addLayers(located.map((row) => L.marker([row.lat, row.lon], {
    title: row.property_name || row.address,
    icon: L.divIcon({ className: 'map-pin', iconSize: [18, 18] }),
  }).bindPopup(() => `<strong>${escapeHtml(row.property_name || row.address)}</strong><br>${escapeHtml(row.address)}<br>
    ${escapeHtml(row.program || '')}, income limit ${escapeHtml(incomeLimitLabel(row, bedrooms))}<br>${contactLinks(row)}`)));
  if (located.length) map.fitBounds(L.latLngBounds(located.map((row) => [row.lat, row.lon])), { padding: [20, 20], maxZoom: 14 });
  const missing = rows.length - located.length;
  document.getElementById('mapStatus').textContent = missing ? `${missing} more in the list below couldn't be placed on the map.` : '';
}

new IntersectionObserver((entries, observer) => {
  if (!entries.some((entry) => entry.isIntersecting)) return;
  observer.disconnect();
  startMap();
}, { rootMargin: '300px' }).observe(mapElement);

function renderPropertyMatches(matches) {
  const rows = propertyArea.value ? matches.filter((row) => row.region === propertyArea.value) : matches;
  propertyTableBody.innerHTML = '';
  if (!rows.length) {
    propertyTableBody.innerHTML =
      '<tr class="empty-row"><td colspan="7">No property matches yet for this input and current property dataset.</td></tr>';
    propertyStatus.textContent = 'No current property matches.';
    propertyShowAllBtn.style.display = 'none';
    return;
  }
  const visibleRows = showAllProperties ? rows : rows.slice(0, 8);
  propertyStatus.textContent = `${rows.length} potentially relevant properties found. Showing ${visibleRows.length}.`;
  propertyShowAllBtn.style.display = rows.length > 8 ? 'inline-block' : 'none';
  propertyShowAllBtn.textContent = showAllProperties ? 'Show Fewer' : `Show More (${rows.length - visibleRows.length} more)`;
  const { bedrooms } = getInput();

  visibleRows.forEach((row) => {
    const tr = document.createElement('tr');
    const propertyCellHtml = `${escapeHtml(row.property_name || 'N/A')}${
      row.address ? `<br><span class="meta">${escapeHtml(row.address)}</span>` : ''
    }`;
    tr.innerHTML = `
      <td data-label="Region">${escapeHtml(row.region)}</td>
      <td data-label="Property"><div>${propertyCellHtml}</div></td>
      <td data-label="Program">${escapeHtml(row.program || 'N/A')}</td>
      <td data-label="Affordable Units">${row.affordable_units || 'Not listed'}</td>
      <td data-label="Income Limit (% of AMI)">${escapeHtml(incomeLimitLabel(row, bedrooms))}</td>
      <td data-label="Affordable Until">${escapeHtml(row.expiration_year || 'Not listed')}</td>
      <td data-label="Contact"><div>${contactLinks(row)}</div></td>
    `;
    propertyTableBody.appendChild(tr);
  });
}

function recalc() {
  const { regionSummaries, programMatches, eligibilityByRegion } = buildMatches();
  const propertyMatches = buildPropertyMatches(eligibilityByRegion);
  currentPropertyMatches = propertyMatches;
  currentEligibility = eligibilityByRegion;
  renderAreaOptions();
  renderRegionSummary(regionSummaries);
  renderProgramMatches(programMatches);
  renderPropertyMatches(currentPropertyMatches);
  renderMap();
}

async function submitFeedback(event) {
  event.preventDefault();
  const text = (feedbackText.value || '').trim();
  if (!text) {
    feedbackStatus.textContent = 'Please enter feedback before submitting.';
    return;
  }
  if (!siteConfig.web3formsKey) {
    feedbackStatus.textContent = 'Feedback is not set up yet.';
    return;
  }

  feedbackStatus.textContent = 'Sending...';
  feedbackSubmit.disabled = true;
  try {
    const payload = {
      access_key: siteConfig.web3formsKey,
      subject: 'MFTE calculator feedback',
      from_name: 'MFTE calculator',
      message: text,
      botcheck: feedbackBotcheck.checked,
    };
    const email = feedbackEmail.value.trim();
    if (email) payload.email = email;
    const resp = await fetch(FORM_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await resp.json();
    if (!resp.ok || !result.success) throw new Error(`HTTP ${resp.status}`);
    feedbackStatus.textContent = 'Thanks, feedback sent.';
    feedbackForm.reset();
    track('feedback-sent');
  } catch (err) {
    console.error(err);
    feedbackStatus.textContent = 'Could not send feedback. Please try again.';
  } finally {
    feedbackSubmit.disabled = false;
  }
}

function parseIsoDate(value) {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

// Income limits come out once a year (around May), so they stay current until the next set is due.
function limitsTier(effectiveDate) {
  const t = freshnessTier(effectiveDate);
  if (t.days === null) return t;
  if (t.days <= 390) return { ...t, tier: 'fresh', label: 'Current' };
  return { ...t, tier: 'stale', label: 'Outdated' };
}

function freshnessTier(effectiveDate) {
  const d = parseIsoDate(effectiveDate);
  if (!d) return { tier: 'unknown', label: 'Unknown', days: null };
  const days = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (days <= 120) return { tier: 'fresh', label: 'Fresh', days };
  if (days <= 365) return { tier: 'aging', label: 'Aging', days };
  return { tier: 'stale', label: 'Outdated', days };
}

function formatDate(value) {
  const d = parseIsoDate(value);
  if (!d) return 'Unknown';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function renderFreshness() {
  if (!freshnessList || !freshnessSummary) return;
  const byProgram = new Map();
  limits.forEach((row) => {
    const key = row.program;
    const eff = row.effective_date || null;
    const prev = byProgram.get(key);
    if (!prev) {
      byProgram.set(key, eff);
      return;
    }
    const prevDate = parseIsoDate(prev);
    const curDate = parseIsoDate(eff);
    if (curDate && (!prevDate || curDate > prevDate)) byProgram.set(key, eff);
  });

  const entries = [...byProgram.entries()].sort((a, b) => {
    const da = parseIsoDate(a[1]);
    const db = parseIsoDate(b[1]);
    if (db && da) return db - da;
    if (db) return 1;
    if (da) return -1;
    return a[0].localeCompare(b[0]);
  });

  const tiers = entries.map(([, eff]) => limitsTier(eff));
  const newest = entries.reduce((acc, [, eff]) => {
    const d = parseIsoDate(eff);
    return d && (!acc || d > acc) ? d : acc;
  }, null);
  const overallTier = tiers.length
    ? (tiers.every((t) => t.tier === 'fresh') ? 'fresh' : tiers.some((t) => t.tier === 'fresh') ? 'aging' : 'stale')
    : 'unknown';

  const newestLabel = newest
    ? newest.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
    : 'unknown';
  freshnessSummary.innerHTML = `
    <span class="freshness-chip freshness-${overallTier}">${overallTier === 'unknown' ? 'No dates' : overallTier === 'fresh' ? 'Up to date' : overallTier === 'aging' ? 'Some tables outdated' : 'Outdated'}</span>
    <span class="freshness-meta">Newest published table: <strong>${escapeHtml(newestLabel)}</strong></span>
  `;

  freshnessList.innerHTML = entries
    .map(([program, eff]) => {
      const t = limitsTier(eff);
      const url = PROGRAM_URLS[program];
      const safeUrl = url ? normalizeHttpUrl(url) : null;
      const link = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">source</a>`
        : '';
      return `
        <li>
          <span class="freshness-chip freshness-${t.tier}">${t.label}</span>
          <span class="freshness-program">${escapeHtml(displayProgramName(program))}</span>
          <span class="freshness-date">In effect since ${escapeHtml(formatDate(eff))}</span>
          ${link}
        </li>
      `;
    })
    .join('');
}

async function loadData() {
  try {
    const response = await fetch('web/data/limits.json');
    if (!response.ok) throw new Error('Failed to load limits.json');
    const data = await response.json();
    limits = data.map((row) => ({
      ...row,
      ami_percent: toNumber(row.ami_percent),
      household_size: toNumber(row.household_size),
      income_limit: toNumber(row.income_limit),
      bedroom_count: toNumber(row.bedroom_count),
    }));
    dataStatus.textContent = `Loaded ${limits.length} rows.`;
    renderFreshness();
    recalc();
  } catch (err) {
    console.error(err);
    dataStatus.textContent = 'Failed to load data. Make sure limits.json exists.';
  }
}

function renderPropertySources(sources) {
  const oldest = sources.map((s) => s.checked).sort()[0];
  propertyDates.textContent = `Property lists last checked ${formatDate(oldest)}.`;
  propertyFreshnessList.innerHTML = sources
    .map((s) => {
      const t = freshnessTier(s.updated);
      return `
        <li>
          <span class="freshness-chip freshness-${t.tier}">${t.label}</span>
          <span class="freshness-program">${escapeHtml(s.name)} (${Number(s.count)})</span>
          <span class="freshness-date">Updated ${escapeHtml(formatDate(s.updated))} · checked ${escapeHtml(formatDate(s.checked))}</span>
          <a href="${escapeHtml(normalizeHttpUrl(s.url) || '#')}" target="_blank" rel="noopener noreferrer">source</a>
        </li>
      `;
    })
    .join('');
}

async function loadProperties() {
  try {
    const response = await fetch('web/data/properties.json');
    if (!response.ok) throw new Error('Failed to load properties.json');
    const data = await response.json();
    fetch('web/data/property_sources.json')
      .then((r) => r.json())
      .then(renderPropertySources)
      .catch(console.warn);
    properties = data.map((row) => ({
      ...row,
      ami_percent: toNumber(row.ami_percent),
      affordable_units: toNumber(row.affordable_units),
    }));
    websiteUses = new Map();
    properties.forEach((row) => websiteUses.set(row.website, (websiteUses.get(row.website) || 0) + 1));
    propertyStatus.textContent = `Loaded ${properties.length} property rows.`;
    recalc();
  } catch (err) {
    console.warn(err);
    propertyStatus.textContent = 'Property dataset unavailable.';
  }
}

recalcBtn.addEventListener('click', recalc);
recalcBtn.addEventListener('click', () => {
  track('calculator-used');
});
themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  setTheme(current === 'dark' ? 'light' : 'dark');
});
[householdInput, incomeInput, bedroomsSelect].forEach((el) => {
  el.addEventListener('change', recalc);
  el.addEventListener('change', () => {
    track('calculator-used');
  });
});
function initHelpfulButtons() {
  if (!helpfulYesBtn || !helpfulNoBtn) return;
  const existing = localStorage.getItem(HELPFUL_VOTE_KEY);
  if (existing === 'yes' || existing === 'no') {
    markHelpfulVoted(existing, false);
  }
  helpfulYesBtn.addEventListener('click', () => recordHelpful('yes'));
  helpfulNoBtn.addEventListener('click', () => recordHelpful('no'));
}

function recordHelpful(vote) {
  if (localStorage.getItem(HELPFUL_VOTE_KEY)) return;
  localStorage.setItem(HELPFUL_VOTE_KEY, vote);
  markHelpfulVoted(vote, true);
  track(vote === 'yes' ? 'helpful-yes' : 'helpful-no');
}

function markHelpfulVoted(vote, justVoted) {
  [helpfulYesBtn, helpfulNoBtn].forEach((btn) => {
    if (!btn) return;
    btn.disabled = true;
    btn.classList.remove('helpful-selected');
  });
  const selected = vote === 'yes' ? helpfulYesBtn : helpfulNoBtn;
  if (selected) selected.classList.add('helpful-selected');
  if (helpfulStatus) {
    helpfulStatus.textContent = justVoted
      ? 'Thanks for the feedback!'
      : vote === 'yes'
      ? 'You marked this helpful. Thanks!'
      : 'You marked this not helpful. Thanks for the signal.';
  }
}

initHelpfulButtons();
feedbackForm.addEventListener('submit', submitFeedback);
document.getElementById('suggestProperty')?.addEventListener('click', (event) => {
  event.preventDefault();
  if (!feedbackText.value.trim()) feedbackText.value = 'Building name:\nAddress or website:\nWhat to add or fix: ';
  feedbackForm.scrollIntoView({ block: 'center' });
  feedbackText.focus({ preventScroll: true });
});
propertyArea.addEventListener('change', () => {
  track('properties-browsed');
  showAllProperties = false;
  renderPropertyMatches(currentPropertyMatches);
  renderMap();
});
propertyShowAllBtn.addEventListener('click', () => {
  showAllProperties = !showAllProperties;
  track('properties-browsed');
  renderPropertyMatches(currentPropertyMatches);
});
// The floating link is only useful while the form is off screen.
new IntersectionObserver(([entry]) => {
  document.getElementById('feedbackTab').classList.toggle('is-hidden', entry.isIntersecting);
}).observe(document.getElementById('feedback'));

const messageDialog = document.getElementById('messageDialog');
const messageText = document.getElementById('messageText');
const messageStatus = document.getElementById('messageStatus');
const messageBaths = document.getElementById('messageBaths');
let messageRow = null;

// Best place to paste a message: the site's contact page, then the site, then a search.
function contactTarget(row) {
  const page = normalizeHttpUrl(row.contact_page);
  const site = normalizeHttpUrl(row.website);
  if (page) return [withSource(page), 'contact page'];
  if (site) return [withSource(site), 'website'];
  return [searchLink(row), 'search'];
}

function draftMessage(row) {
  const { household, income, bedrooms } = getInput();
  const place = row.property_name || row.address;
  const region = currentEligibility.get(resolveEligibilityRegion(row.region, row.county, currentEligibility));
  const [source, link] = (region && AMI_SOURCES[region.region]) || [];
  const year = region && limits.find((limit) => limit.region === region.region)?.effective_date?.slice(0, 4);
  const cited = source ? `, based on the ${year} income limits from ${source} (${link})` : '';
  const ami = region && region.regionAmiPct ? ` That's around ${region.regionAmiPct}% of the area median income${cited}.` : '';
  const baths = messageBaths.value ? `, ${messageBaths.value}-bath` : '';
  const home = bedrooms ? `a ${bedrooms}-bedroom${baths}` : `a studio${baths}`;
  return `Hi,

I found ${place} on mftecalculator.com. I'm looking for ${home} income-restricted apartment there. My household is ${household} ${household === 1 ? 'person' : 'people'} with a yearly income of about ${money(income)}.${ami}

Do you have any units I might qualify for, either now or coming up soon? If so, could you tell me the rent, the income limit and how to apply?

Thank you,
`;
}

// The draft stays in the visitor's browser. Only the fact that someone used it is counted, never the text.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-message]');
  if (!button) return;
  messageRow = properties[Number(button.dataset.message)];
  document.getElementById('messageTitle').textContent = `Message ${messageRow.property_name || messageRow.address}`;
  const [link, label] = contactTarget(messageRow);
  document.getElementById('messageEmail').hidden = !messageRow.email;
  const contactButton = document.getElementById('messageContact');
  contactButton.textContent = label === 'search' ? 'Copy and search' : `Copy and open ${label}`;
  contactButton.dataset.link = link;
  document.getElementById('messageHint').textContent = messageRow.email
    ? `Your email app will open with ${messageRow.email} filled in. Nothing is sent until you send it.`
    : label === 'search'
      ? "We don't have an email or website for this building. We'll copy your message and search for the building, so you can find where to send it."
      : `We don't have an email for this building. We'll copy your message and open its ${label}, so you can paste it there.`;
  messageText.value = draftMessage(messageRow);
  messageStatus.textContent = '';
  messageDialog.showModal();
});
document.getElementById('messageEmail').addEventListener('click', () => {
  const subject = `Income-restricted units at ${messageRow.property_name || messageRow.address}`;
  track('message-drafted');
  window.location.href = `mailto:${messageRow.email || ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(messageText.value.replace(/\n/g, '\r\n'))}`;
});
document.getElementById('messageContact').addEventListener('click', (event) => {
  // Copying this way finishes before the new tab takes focus.
  messageText.select();
  messageStatus.textContent = document.execCommand('copy') ? 'Copied. Now paste it on the page that opened.' : 'Select the text and copy it.';
  track('message-drafted');
  window.open(event.currentTarget.dataset.link, '_blank', 'noopener');
});
document.getElementById('messageCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(messageText.value);
    messageStatus.textContent = 'Copied.';
    track('message-drafted');
  } catch {
    messageText.select();
    messageStatus.textContent = 'Select the text and copy it.';
  }
});
// Swap only the apartment description, so edits elsewhere in the message are kept.
messageBaths.addEventListener('change', () => {
  const baths = messageBaths.value ? `, ${messageBaths.value}-bath` : '';
  messageText.value = messageText.value.replace(/(\d-bedroom|a studio)(, [\d.]+-bath)?/, (_, home) => home + baths);
});
document.getElementById('messageClose').addEventListener('click', () => messageDialog.close());

function trackLink(event) {
  const link = event.target.closest('a[data-track]');
  if (link) track(link.dataset.track);
}
document.addEventListener('click', trackLink);
document.addEventListener('auxclick', (event) => {
  if (event.button === 1) trackLink(event); // Middle click opens a new tab.
});

initTheme();
initTracking();
loadData();
loadProperties();
