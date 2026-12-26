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
const propertyDetails = document.getElementById('propertyDetails');
const propertySummary = document.getElementById('propertySummary');
const propertyShowAllBtn = document.getElementById('propertyShowAll');
const feedbackForm = document.getElementById('feedbackForm');
const feedbackText = document.getElementById('feedbackText');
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
let showAllProperties = false;
const APP_INSTANCE_ID_KEY = 'mfte_app_instance_id';
const LAST_DAU_DAY_KEY = 'mfte_last_dau_day';
const EVENT_THROTTLE_PREFIX = 'mfte_event_last_';
const PROGRAM_URLS = {
  'Seattle Office of Housing': 'https://www.seattle.gov/housing/renters/find-housing',
  'ARCH Rental Program': 'https://www.archhousing.org/rental-program',
  'Pierce County Tax Credit': 'https://www.huduser.gov/portal/datasets/mtsp.html',
  HASCO: 'https://hasco.org/applicants/info-on-eligibility/',
  'HUD AMI Baseline': 'https://www.huduser.gov/portal/datasets/il.html',
};
let appConfig = { feedbackApiUrl: '', analyticsApiUrl: '' };

function getAppInstanceId() {
  const existing = localStorage.getItem(APP_INSTANCE_ID_KEY);
  if (existing) return existing;
  const generated = (window.crypto && window.crypto.randomUUID)
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(APP_INSTANCE_ID_KEY, generated);
  return generated;
}

function getIsoUtcDay() {
  return new Date().toISOString().slice(0, 10);
}

function shouldSendThrottledEvent(eventType, minSeconds) {
  const key = `${EVENT_THROTTLE_PREFIX}${eventType}`;
  const now = Date.now();
  const last = Number(localStorage.getItem(key) || 0);
  if (Number.isFinite(last) && last > 0 && now - last < minSeconds * 1000) return false;
  localStorage.setItem(key, String(now));
  return true;
}

function sendAnalyticsEvent(eventType) {
  if (!appConfig.analyticsApiUrl) return;
  const payload = {
    eventType,
    clientId: getAppInstanceId(),
    sentAt: new Date().toISOString(),
    page: window.location.pathname,
  };
  fetch(appConfig.analyticsApiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

function trackDailyActive() {
  const today = getIsoUtcDay();
  const lastDay = localStorage.getItem(LAST_DAU_DAY_KEY);
  if (lastDay === today) return;
  localStorage.setItem(LAST_DAU_DAY_KEY, today);
  sendAnalyticsEvent('daily_active');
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

function buildPropertyMatches(eligibilityByRegion) {
  if (!properties.length) return [];
  const rows = properties
    .map((row) => {
      const eligibilityRegion = resolveEligibilityRegion(row.region, row.county, eligibilityByRegion);
      if (!eligibilityRegion) return null;
      const regionRow = eligibilityByRegion.get(eligibilityRegion);
      if (!regionRow || !regionRow.eligible) return null;
      if (row.ami_percent !== null && regionRow.regionAmiPct !== null && regionRow.regionAmiPct > row.ami_percent) return null;
      return {
        ...row,
        regionAmiPct: regionRow.regionAmiPct,
      };
    })
    .filter(Boolean);
  rows.sort((a, b) => {
    if (a.region !== b.region) return a.region.localeCompare(b.region);
    return (Number(b.affordable_units) || 0) - (Number(a.affordable_units) || 0);
  });
  return rows.slice(0, 120);
}

function bedroomAmiCap(row, bedrooms) {
  if (bedrooms === 0) return row.studio_unit_ami ?? row.micro_unit_ami ?? row.ami_percent ?? null;
  if (bedrooms === 1) return row.one_bedroom_ami ?? row.ami_percent ?? null;
  if (bedrooms === 2) return row.two_bedroom_ami ?? row.ami_percent ?? null;
  if (bedrooms === 3) return row.three_bedroom_ami ?? row.ami_percent ?? null;
  return row.ami_percent ?? null;
}

function bedroomRentCap(row, bedrooms) {
  let value = null;
  if (bedrooms === 0) value = row.studio_rent_cap ?? null;
  if (bedrooms === 1) value = row.one_bedroom_rent_cap ?? null;
  if (bedrooms === 2) value = row.two_bedroom_rent_cap ?? null;
  if (bedrooms === 3) value = row.three_bedroom_rent_cap ?? null;
  if (!Number.isFinite(Number(value))) return null;
  if (Number(value) < 300) return null;
  return Number(value);
}

function renderPropertyMatches(rows) {
  propertyTableBody.innerHTML = '';
  if (!rows.length) {
    propertyTableBody.innerHTML =
      '<tr class="empty-row"><td colspan="8">No property matches yet for this input and current property dataset.</td></tr>';
    propertyStatus.textContent = 'No current property matches.';
    propertySummary.textContent = 'Show property matches (0)';
    propertyShowAllBtn.style.display = 'none';
    return;
  }
  const visibleRows = showAllProperties ? rows : rows.slice(0, 12);
  propertyStatus.textContent = `${rows.length} potentially relevant properties found. Showing ${visibleRows.length}.`;
  propertySummary.textContent = `Show property matches (${rows.length})`;
  propertyShowAllBtn.style.display = rows.length > 12 ? 'inline-block' : 'none';
  propertyShowAllBtn.textContent = showAllProperties ? 'Show Fewer' : `Show More (${rows.length - visibleRows.length} more)`;
  const { bedrooms } = getInput();

  visibleRows.forEach((row) => {
    const tr = document.createElement('tr');
    const selectedAmiCap = bedroomAmiCap(row, bedrooms);
    const selectedRentCap = bedroomRentCap(row, bedrooms);
    const contactParts = [];
    const safeWebsite = normalizeHttpUrl(row.website);
    if (safeWebsite) {
      contactParts.push(`<a href="${escapeHtml(safeWebsite)}" target="_blank" rel="noopener noreferrer">Website</a>`);
    }
    const safePhoneTel = normalizePhoneForTel(row.phone);
    if (safePhoneTel) {
      contactParts.push(`<a href="tel:${encodeURIComponent(safePhoneTel)}">${escapeHtml(row.phone)}</a>`);
    }
    const safeSourceUrl = normalizeHttpUrl(row.source_item_url);
    if (!contactParts.length && safeSourceUrl) {
      contactParts.push(`<a href="${escapeHtml(safeSourceUrl)}" target="_blank" rel="noopener noreferrer">Source</a>`);
    }
    const propertyCellHtml = `${escapeHtml(row.property_name || 'N/A')}${
      row.address ? `<br><span class="meta">${escapeHtml(row.address)}</span>` : ''
    }`;
    tr.innerHTML = `
      <td data-label="Region">${escapeHtml(row.region)}</td>
      <td data-label="Property">${propertyCellHtml}</td>
      <td data-label="Program">${escapeHtml(row.program || 'N/A')}</td>
      <td data-label="Affordable Units">${Number.isFinite(Number(row.affordable_units)) ? Number(row.affordable_units) : 'N/A'}</td>
      <td data-label="Selected Bedroom AMI Cap">${Number.isFinite(Number(selectedAmiCap)) ? `${Number(selectedAmiCap)}%` : 'N/A'}</td>
      <td data-label="Selected Bedroom Rent">${Number.isFinite(Number(selectedRentCap)) ? money(selectedRentCap) : 'N/A'}</td>
      <td data-label="Expiration">${escapeHtml(row.expiration_date || 'N/A')}</td>
      <td data-label="Contact">${contactParts.join(' | ') || 'N/A'}</td>
    `;
    propertyTableBody.appendChild(tr);
  });
}

function recalc() {
  const { regionSummaries, programMatches, eligibilityByRegion } = buildMatches();
  const propertyMatches = buildPropertyMatches(eligibilityByRegion);
  currentPropertyMatches = propertyMatches;
  renderRegionSummary(regionSummaries);
  renderProgramMatches(programMatches);
  renderPropertyMatches(currentPropertyMatches);
}

async function submitFeedback(event) {
  event.preventDefault();
  const text = (feedbackText.value || '').trim();
  if (!text) {
    feedbackStatus.textContent = 'Please enter feedback before submitting.';
    return;
  }
  if (!appConfig.feedbackApiUrl) {
    feedbackStatus.textContent = 'Feedback endpoint is not configured yet.';
    return;
  }

  feedbackStatus.textContent = 'Sending...';
  try {
    const payload = {
      message: text,
      submittedAt: new Date().toISOString(),
      userInput: getInput(),
      userAgent: navigator.userAgent,
      page: window.location.href,
    };
    const resp = await fetch(appConfig.feedbackApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    feedbackStatus.textContent = 'Thanks, feedback sent.';
    feedbackText.value = '';
    sendAnalyticsEvent('feedback_submitted');
  } catch (err) {
    console.error(err);
    feedbackStatus.textContent = 'Could not send feedback. Please try again.';
  }
}

async function loadConfig() {
  try {
    const response = await fetch('/web/config.json');
    if (!response.ok) return;
    const cfg = await response.json();
    appConfig = { ...appConfig, ...cfg };
  } catch (err) {
    console.warn('Config load skipped', err);
  }
}

function parseIsoDate(value) {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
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

  const tiers = entries.map(([, eff]) => freshnessTier(eff));
  const newest = entries.reduce((acc, [, eff]) => {
    const d = parseIsoDate(eff);
    return d && (!acc || d > acc) ? d : acc;
  }, null);
  const overallTier = tiers.length
    ? (tiers.some((t) => t.tier === 'fresh') ? 'fresh' : tiers.some((t) => t.tier === 'aging') ? 'aging' : 'stale')
    : 'unknown';

  const newestLabel = newest
    ? newest.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
    : 'unknown';
  freshnessSummary.innerHTML = `
    <span class="freshness-chip freshness-${overallTier}">${overallTier === 'unknown' ? 'No dates' : overallTier === 'fresh' ? 'Up to date' : overallTier === 'aging' ? 'Some aging tables' : 'Outdated'}</span>
    <span class="freshness-meta">Newest published table: <strong>${escapeHtml(newestLabel)}</strong></span>
  `;

  freshnessList.innerHTML = entries
    .map(([program, eff]) => {
      const t = freshnessTier(eff);
      const ageText = t.days === null ? '' : t.days < 1 ? 'today' : `${t.days} day${t.days === 1 ? '' : 's'} old`;
      const url = PROGRAM_URLS[program];
      const safeUrl = url ? normalizeHttpUrl(url) : null;
      const link = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">source</a>`
        : '';
      return `
        <li>
          <span class="freshness-chip freshness-${t.tier}" title="${escapeHtml(ageText)}">${t.label}</span>
          <span class="freshness-program">${escapeHtml(displayProgramName(program))}</span>
          <span class="freshness-date">${escapeHtml(formatDate(eff))}${ageText ? ` · ${escapeHtml(ageText)}` : ''}</span>
          ${link}
        </li>
      `;
    })
    .join('');
}

async function loadData() {
  try {
    const response = await fetch('/web/data/limits.json');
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

async function loadProperties() {
  try {
    const response = await fetch('/web/data/properties.json');
    if (!response.ok) throw new Error('Failed to load properties.json');
    const data = await response.json();
    properties = data.map((row) => ({
      ...row,
      ami_percent: toNumber(row.ami_percent),
      affordable_units: toNumber(row.affordable_units),
      mfte_units: toNumber(row.mfte_units),
    }));
    propertyStatus.textContent = `Loaded ${properties.length} property rows.`;
    recalc();
  } catch (err) {
    console.warn(err);
    propertyStatus.textContent = 'Property dataset unavailable.';
  }
}

recalcBtn.addEventListener('click', recalc);
recalcBtn.addEventListener('click', () => {
  if (shouldSendThrottledEvent('recalculate', 60)) sendAnalyticsEvent('recalculate');
});
themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  setTheme(current === 'dark' ? 'light' : 'dark');
});
[householdInput, incomeInput, bedroomsSelect].forEach((el) => {
  el.addEventListener('change', recalc);
  el.addEventListener('change', () => {
    if (shouldSendThrottledEvent('recalculate', 60)) sendAnalyticsEvent('recalculate');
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
  sendAnalyticsEvent(vote === 'yes' ? 'helpful_yes' : 'helpful_no');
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
propertyShowAllBtn.addEventListener('click', () => {
  showAllProperties = !showAllProperties;
  renderPropertyMatches(currentPropertyMatches);
  sendAnalyticsEvent('property_toggle');
});

initTheme();
loadConfig().then(() => {
  trackDailyActive();
  return Promise.all([loadData(), loadProperties()]);
});
