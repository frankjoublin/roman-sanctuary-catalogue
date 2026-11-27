let colonies = [];
let references = [];
let selectedColony = null;
let selectedCategory = 'general';
let selectedExcerptIds = new Set();
let editingExcerptId = null;
let selectionWriteQueue = Promise.resolve();
const generatedCataloguePreviews = new Map();
let excerptHighlightTimer = null;
let pendingReferencePick = null;
let editingColonyId = null;
let editingSanctuaries = null;

const $ = (id) => document.getElementById(id);
const excerptDialog = $('excerptDialog');
const referencesDialog = $('referencesDialog');
const pdfReferenceDialog = $('pdfReferenceDialog');
const createColonyDialog = $('createColonyDialog');
let pendingSourceFile = null;
let pendingSourceKind = 'pdf';
let pendingSourceMime = 'application/pdf';
let pdfImportInProgress = false;
let openReferencesAfterPdfClose = false;

async function load() {
  const [colonyResponse, referenceResponse, catalogueResponse] = await Promise.all([fetch('/api/colonies'), fetch('/api/references'), fetch('/api/catalogue')]);
  if (!colonyResponse.ok || !referenceResponse.ok || !catalogueResponse.ok) throw new Error('Arbeitsbereich, Literatur oder Katalog konnten nicht geladen werden.');
  colonies = await colonyResponse.json();
  references = await referenceResponse.json();
  const catalogue = await catalogueResponse.json();
  const catalogueSites = new Map((catalogue.sites || []).map((site) => [site.id, site]));
  colonies.forEach((colony) => {
    const savedSite = catalogueSites.get(colony.id);
    if (!colony.geolocation && savedSite?.geolocation) colony.geolocation = savedSite.geolocation;
  });
  colonies.forEach(ensureExcerptCollection);
  hydrateCataloguePreviews(catalogue);
  selectedColony = colonies[0] || null;
  if (!selectedColony) {
    renderColonies();
    renderEmptyWorkspace();
    return;
  }
  selectedCategory = (selectedColony.Excerpts || []).some((excerpt) => !excerpt.category) ? 'pending' : 'general';
  selectCategory(selectedCategory);
}

function sourceNumbersForColony(colony, evidenceSnapshots = []) {
  const numbers = new Map();
  (colony.Excerpts || []).forEach((excerpt, index) => {
    const number = Number(excerpt.referenceNumber) || excerptNumberFromId(colony.id, excerpt.id) || index + 1;
    numbers.set(excerpt.id, number);
  });
  const snapshots = evidenceSnapshots.filter((item) => item.siteId === colony.id)
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
  let nextNumber = Math.max(0, ...numbers.values()) + 1;
  snapshots.forEach((item) => {
    if (numbers.has(item.excerptId)) return;
    const number = Number(item.referenceNumber) || excerptNumberFromId(colony.id, item.excerptId) || nextNumber++;
    numbers.set(item.excerptId, number);
  });
  return numbers;
}

function excerptNumberFromId(siteId, excerptId) {
  const match = String(excerptId || '').match(new RegExp('^' + siteId + '-(\\d+)$'));
  return match ? Number(match[1]) : null;
}

function makeExcerptIdentity(colony, preferredId = '') {
  const usedNumbers = new Set((colony.Excerpts || []).map((excerpt, index) =>
    Number(excerpt.referenceNumber) || excerptNumberFromId(colony.id, excerpt.id) || index + 1
  ));
  const preferredNumber = excerptNumberFromId(colony.id, preferredId);
  const nextReferenceNumber = Number(colony.nextExcerptReferenceNumber) || 1;
  if (preferredNumber && preferredNumber >= nextReferenceNumber && !usedNumbers.has(preferredNumber)) {
    colony.nextExcerptReferenceNumber = Math.max(Number(colony.nextExcerptReferenceNumber) || 1, preferredNumber + 1);
    return { id: `${colony.id}-${preferredNumber}`, referenceNumber: preferredNumber };
  }
  let referenceNumber = Math.max(nextReferenceNumber, ...usedNumbers, 0);
  while (usedNumbers.has(referenceNumber)) referenceNumber += 1;
  colony.nextExcerptReferenceNumber = referenceNumber + 1;
  return { id: `${colony.id}-${referenceNumber}`, referenceNumber };
}

function hydrateCataloguePreviews(catalogue) {
  generatedCataloguePreviews.clear();
  for (const colony of colonies) {
    const savedEntries = (catalogue.entries || []).filter((entry) => entry.site?.id === colony.id);
    const entries = completeCatalogueEntries(colony, savedEntries);
    const currentSanctuaryIds = new Set((colony.sanctuaries || []).map((sanctuary) => sanctuary.id));
    const hasSavedCurrentEntries = savedEntries.some((entry) => currentSanctuaryIds.has(entry.sanctuaryId));
    generatedCataloguePreviews.set(colony.id, {
      entries,
      sourceNumbers: sourceNumbersForColony(colony, catalogue.evidenceSnapshots || []),
      hasUnsavedChanges: false,
      isPersisted: hasSavedCurrentEntries
    });
  }
}

async function loadCatalogueForColony(colonyId) {
  const existing = generatedCataloguePreviews.get(colonyId);
  if (existing?.entries?.length) return;
  const response = await fetch('/api/catalogue');
  const catalogue = await response.json();
  if (!response.ok) throw new Error(catalogue.error || 'Der Katalog konnte nicht geladen werden.');
  const colony = colonies.find((item) => item.id === colonyId);
  if (!colony) return;
  const entries = (catalogue.entries || []).filter((entry) => entry.site?.id === colonyId);
  const completeEntries = completeCatalogueEntries(colony, entries);
  const currentSanctuaryIds = new Set((colony.sanctuaries || []).map((sanctuary) => sanctuary.id));
  const hasSavedCurrentEntries = entries.some((entry) => currentSanctuaryIds.has(entry.sanctuaryId));
  generatedCataloguePreviews.set(colonyId, {
    entries: completeEntries,
    sourceNumbers: sourceNumbersForColony(colony, catalogue.evidenceSnapshots || []),
    hasUnsavedChanges: false,
    isPersisted: hasSavedCurrentEntries
  });
  if (selectedColony?.id !== colonyId) return;
  if (completeEntries.length) {
    const preview = generatedCataloguePreviews.get(colonyId);
    renderCatalogueDrafts(preview.entries, preview.sourceNumbers);
    $('draftStatus').className = 'draft-status';
    $('draftStatus').textContent = hasSavedCurrentEntries
      ? 'Der gespeicherte Katalog dieser Kolonie wurde geladen.'
      : 'Noch kein Katalog gespeichert. Alle Überschriften sind vorbereitet und können mit Sätzen gefüllt werden.';
  } else {
    $('draftFields').innerHTML = '';
    $('draftStatus').className = 'draft-status';
    $('draftStatus').textContent = 'Für diese Kolonie ist noch kein Katalog gespeichert. Erstellen Sie einen Entwurf aus den ausgewählten Auszügen.';
  }
}

function ensureExcerptCollection(colony) {
  if (!Array.isArray(colony.Excerpts)) {
    const excerpts = [];
    for (const item of colony.generalExcerpts || []) excerpts.push({ ...item, category: item.category || 'general' });
    for (const sanctuary of colony.sanctuaries || []) {
      for (const item of sanctuary.excerpts || []) excerpts.push({ ...item, category: item.category || sanctuary.id });
      delete sanctuary.excerpts;
    }
    colony.Excerpts = excerpts;
    delete colony.generalExcerpts;
  }
  if (!Array.isArray(colony.Excerpts)) colony.Excerpts = [];
  (colony.sanctuaries || []).forEach((sanctuary) => delete sanctuary.excerpts);
  colony.Excerpts.forEach((excerpt) => {
    if (typeof excerpt.selectedForDraft !== 'boolean') excerpt.selectedForDraft = true;
  });
}

function excerptsForCategory(category, colony = selectedColony) {
  const entries = colony?.Excerpts || [];
  if (category === 'pending') return entries.filter((item) => !item.category);
  if (category === 'general') return entries.filter((item) => item.category === 'general');
  return entries.filter((item) => item.category === category);
}

function persistCurrentSelection() {
  if (!selectedColony) return;
  const colonyId = selectedColony.id;
  const category = selectedCategory;
  const selectedIds = Array.from(selectedExcerptIds);
  excerptsForCategory(category).forEach((excerpt) => {
    excerpt.selectedForDraft = selectedExcerptIds.has(excerpt.id);
  });
  selectionWriteQueue = selectionWriteQueue.catch(() => {}).then(async () => {
    const response = await fetch('/api/save-selection', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colonyId, category, selectedExcerptIds: selectedIds })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Auswahl konnte nicht gespeichert werden.');
    if (selectedColony?.id === colonyId) {
      $('saveLabel').textContent = 'Auswahl gespeichert ✓';
      setTimeout(() => { $('saveLabel').textContent = 'Änderungen speichern'; }, 1400);
    }
  }).catch((error) => {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  });
}

function categoryName(category) {
  if (category === 'pending') return 'Nicht klassifiziert';
  if (category === 'general') return 'Kolonie';
  return selectedColony?.sanctuaries?.find((sanctuary) => sanctuary.id === category)?.name || 'Unbekanntes Heiligtum';
}

function renderColonies() {
  $('colonyNav').innerHTML = colonies.map((colony) => {
    const expanded = colony.id === selectedColony?.id;
    const count = (colony.Excerpts || []).length;
    const subItems = expanded
      ? `<div class="colony-options">${excerptsForCategory('pending', colony).length ? `<button class="colony-option ${selectedCategory === 'pending' ? 'active' : ''}" data-category="pending"><span>Nicht klassifiziert</span><small>${excerptsForCategory('pending', colony).length}</small></button>` : ''}<button class="colony-option ${selectedCategory === 'general' ? 'active' : ''}" data-category="general"><span>Kolonie</span><small>${excerptsForCategory('general', colony).length}</small></button>${(colony.sanctuaries || []).map((sanctuary) => `<button class="colony-option ${selectedCategory === sanctuary.id ? 'active' : ''}" data-category="${escapeHtml(sanctuary.id)}"><span>${escapeHtml(sanctuary.name)}</span><small>${excerptsForCategory(sanctuary.id, colony).length}</small></button>`).join('')}</div>`
      : '';
    return `<div class="colony-group"><div class="colony-heading"><button class="colony-button ${expanded ? 'active' : ''}" data-colony="${escapeHtml(colony.id)}" aria-expanded="${expanded}"><span>${escapeHtml(colony.name)}</span><small>${count}</small></button><button type="button" class="colony-metadata-edit" data-edit-colony="${escapeHtml(colony.id)}" title="Koloniemetadaten bearbeiten" aria-label="Metadaten von ${escapeHtml(colony.name)} bearbeiten"><i class="ti ti-pencil" aria-hidden="true"></i></button><button type="button" class="colony-delete" data-delete-colony="${escapeHtml(colony.id)}" title="Kolonie samt allen Auszügen löschen" aria-label="Kolonie ${escapeHtml(colony.name)} löschen"><i class="ti ti-x" aria-hidden="true"></i></button></div>${subItems}</div>`;
  }).join('');

  document.querySelectorAll('[data-colony]').forEach((button) => button.addEventListener('click', () => {
    pendingReferencePick = null;
    $('excerptList').classList.remove('pick-reference-mode');
    selectedColony = colonies.find((colony) => colony.id === button.dataset.colony);
    selectedCategory = (selectedColony.Excerpts || []).some((excerpt) => !excerpt.category) ? 'pending' : 'general';
    selectCategory(selectedCategory);
    loadCatalogueForColony(selectedColony.id).catch((error) => {
      if (selectedColony?.id !== button.dataset.colony) return;
      $('draftStatus').className = 'draft-status error';
      $('draftStatus').textContent = error.message;
    });
  }));
  document.querySelectorAll('[data-category]').forEach((button) => button.addEventListener('click', () => selectCategory(button.dataset.category)));
  document.querySelectorAll('[data-edit-colony]').forEach((button) => button.addEventListener('click', () => openEditColonyDialog(button.dataset.editColony)));
  document.querySelectorAll('[data-delete-colony]').forEach((button) => button.addEventListener('click', () => deleteColony(button.dataset.deleteColony)));

  $('pageTitle').textContent = selectedColony?.name || 'Noch keine Kolonien';
  if (!selectedColony) {
    $('pageSubtitle').textContent = 'Legen Sie über + eine Kolonie an, um mit dem Katalog zu beginnen.';
    return;
  }
  const geolocation = selectedColony.geolocation;
  const coordinates = geolocation?.latitude != null && geolocation?.longitude != null
    ? `Koordinaten ${geolocation.latitude}, ${geolocation.longitude}`
    : '';
  const locationText = [geolocation?.summary || '', coordinates].filter(Boolean).join(' · ');
  const locationExcerpt = (selectedColony.Excerpts || []).find((excerpt) =>
    excerpt.id === geolocation?.excerptId ||
    (excerpt.webResearch && (excerpt.referenceId === geolocation?.referenceId || excerpt.webSourceUrl === geolocation?.sourceUrl))
  );
  const locationReferenceNumber = locationExcerpt
    ? Number(locationExcerpt.referenceNumber) || excerptNumberFromId(selectedColony.id, locationExcerpt.id)
    : null;
  const subtitle = [selectedColony.region, selectedColony.foundation && `Gründung ${selectedColony.foundation}`, selectedColony.abandonment && `Aufgabe ${selectedColony.abandonment}`, locationText].filter(Boolean).join(' · ');
  const referenceLink = locationExcerpt && locationReferenceNumber
    ? ` <button type="button" class="subtitle-reference-link" data-location-excerpt="${escapeHtml(locationExcerpt.id)}" title="Auszug ${locationReferenceNumber} im Belegene-Panel anzeigen" aria-label="Auszug ${locationReferenceNumber} im Belegene-Panel anzeigen">[${locationReferenceNumber}]</button>`
    : '';
  $('pageSubtitle').innerHTML = `${escapeHtml(subtitle)}${referenceLink}`;
}

function renderEmptyWorkspace() {
  $('sanctuaryName').textContent = 'Keine Kolonie ausgewählt';
  $('excerptList').innerHTML = '<div class="draft-status">Über + im Arbeitsbereich eine neue Kolonie anlegen.</div>';
  $('draftStatus').className = 'draft-status';
  $('draftStatus').textContent = 'Sobald eine Kolonie angelegt wurde, erscheinen hier die Katalogfelder.';
  $('draftFields').innerHTML = '';
  $('draftBtn').disabled = true;
  $('clearCatalogueBtn').disabled = true;
  $('importCatalogueBtn').disabled = true;
  $('exportCatalogueBtn').disabled = true;
  $('saveBtn').disabled = true;
  $('importBtn').disabled = true;
  $('importPdfBtn').disabled = true;
  $('importImageBtn').disabled = true;
  $('exportBtn').disabled = true;
  $('searchLocationBtn').disabled = true;
  $('addExcerptBtn').disabled = true;
  $('refreshExcerptsBtn').disabled = true;
  $('selectAllExcerptsBtn').disabled = true;
  $('deselectExcerptsBtn').disabled = true;
  $('clearExcerptsBtn').disabled = true;
}

function enableWorkspace() {
  $('saveBtn').disabled = false;
  $('clearCatalogueBtn').disabled = false;
  $('importCatalogueBtn').disabled = false;
  $('exportCatalogueBtn').disabled = false;
  $('importBtn').disabled = false;
  $('importPdfBtn').disabled = false;
  $('importImageBtn').disabled = false;
  $('exportBtn').disabled = false;
  $('searchLocationBtn').disabled = false;
  $('addExcerptBtn').disabled = false;
  $('refreshExcerptsBtn').disabled = false;
  $('selectAllExcerptsBtn').disabled = false;
  $('deselectExcerptsBtn').disabled = false;
  $('clearExcerptsBtn').disabled = false;
}

function colonyIdFromName(name) {
  const base = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'kolonie';
  let id = base;
  let number = 2;
  while (colonies.some((colony) => colony.id === id)) id = `${base}-${number++}`;
  return id;
}

function openCreateColonyDialog() {
  editingColonyId = null;
  editingSanctuaries = null;
  $('createColonyForm').reset();
  $('sanctuaryManager').hidden = true;
  $('colonyDialogTitle').textContent = 'Neue Kolonie';
  $('colonySubmitLabel').textContent = 'Kolonie anlegen';
  $('createColonySubmit').querySelector('.ti').className = 'ti ti-plus';
  $('createColonyError').hidden = true;
  $('createColonyError').textContent = '';
  createColonyDialog.showModal();
  $('newColonyName').focus();
}

function openEditColonyDialog(id) {
  const colony = colonies.find((item) => item.id === id);
  if (!colony) return;
  editingColonyId = id;
  editingSanctuaries = (colony.sanctuaries || []).map((sanctuary) => ({
    ...sanctuary,
    uncertainties: [...(sanctuary.uncertainties || [])]
  }));
  $('createColonyForm').reset();
  $('sanctuaryManager').hidden = false;
  $('colonyDialogTitle').textContent = 'Kolonie bearbeiten';
  $('colonySubmitLabel').textContent = 'Änderungen speichern';
  $('createColonySubmit').querySelector('.ti').className = 'ti ti-device-floppy';
  $('newColonyName').value = colony.name || '';
  $('newColonyRegion').value = colony.region || '';
  $('newColonyFoundation').value = colony.foundation || '';
  $('newColonyAbandonment').value = colony.abandonment || '';
  $('newColonyGeolocation').value = geolocationFormValue(colony.geolocation);
  renderSanctuaryManager();
  $('createColonyError').hidden = true;
  $('createColonyError').textContent = '';
  createColonyDialog.showModal();
  $('newColonyName').focus();
}

function cancelColonyDialog() {
  editingColonyId = null;
  editingSanctuaries = null;
  createColonyDialog.close();
}

function renderSanctuaryManager() {
  const sanctuaries = editingSanctuaries || [];
  $('sanctuaryManagerList').innerHTML = sanctuaries.length
    ? sanctuaries.map((sanctuary) => `<div class="sanctuary-manager-row"><input type="text" required maxlength="180" value="${escapeHtml(sanctuary.name)}" data-sanctuary-name="${escapeHtml(sanctuary.id)}" aria-label="Name des Heiligtums"><button type="button" class="icon-btn danger" data-remove-sanctuary="${escapeHtml(sanctuary.id)}" title="Heiligtum entfernen" aria-label="Heiligtum ${escapeHtml(sanctuary.name)} entfernen"><i class="ti ti-x" aria-hidden="true"></i></button></div>`).join('')
    : '<div class="sanctuary-manager-empty">Noch keine Heiligtümer angelegt.</div>';
}

function addSanctuaryFromManager() {
  const colony = colonies.find((item) => item.id === editingColonyId);
  const name = $('newSanctuaryName').value.trim();
  if (!colony || !name) return;
  const normalized = normalizeSanctuaryName(name);
  if ((editingSanctuaries || []).some((sanctuary) => normalizeSanctuaryName(sanctuary.name) === normalized)) {
    $('createColonyError').textContent = 'Dieses Heiligtum ist bereits in der Liste enthalten.';
    $('createColonyError').hidden = false;
    return;
  }
  const slug = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'heiligtum';
  const baseId = `${colony.id}-${slug}`;
  const existingIds = new Set((editingSanctuaries || []).map((sanctuary) => sanctuary.id));
  let id = baseId;
  let suffix = 2;
  while (existingIds.has(id)) id = `${baseId}-${suffix++}`;
  editingSanctuaries.push({ id, name, category: '', location: '', chronology: '', architecture: '', deities: '', preRomanEvidence: '', romanConstructionEvidence: '', interpretation: '', uncertainties: [] });
  $('newSanctuaryName').value = '';
  $('createColonyError').hidden = true;
  $('createColonyError').textContent = '';
  renderSanctuaryManager();
  $('newSanctuaryName').focus();
}

function geolocationFormValue(geolocation) {
  if (!geolocation) return '';
  const coordinates = geolocation.latitude != null && geolocation.longitude != null
    ? `${geolocation.latitude}, ${geolocation.longitude}`
    : '';
  return [geolocation.summary || '', coordinates].filter(Boolean).join(' · ');
}

function geolocationFromForm(value, previous = null) {
  const summary = String(value || '').trim();
  if (!summary) return null;
  if (previous && summary === geolocationFormValue(previous)) return previous;
  const match = summary.match(/(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)/);
  const latitude = match ? Number(match[1]) : null;
  const longitude = match ? Number(match[2]) : null;
  const validCoordinates = Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
  const locationSummary = match
    ? summary.replace(match[0], '').replace(/^[\s·,;|]+|[\s·,;|]+$/g, '').trim()
    : summary;
  return {
    summary: locationSummary,
    latitude: validCoordinates ? latitude : null,
    longitude: validCoordinates ? longitude : null,
    confidence: 'manuell'
  };
}

async function createColony(event) {
  event.preventDefault();
  const name = $('newColonyName').value.trim();
  if (!name) return;
  if (editingColonyId) return updateColonyMetadata(name);
  const colony = {
    id: colonyIdFromName(name),
    name,
    region: $('newColonyRegion').value.trim(),
    foundation: $('newColonyFoundation').value.trim(),
    abandonment: $('newColonyAbandonment').value.trim(),
    geolocation: geolocationFromForm($('newColonyGeolocation').value),
    sanctuaryListNeedsRefresh: true,
    nextExcerptReferenceNumber: 1,
    sanctuaries: [],
    Excerpts: []
  };
  const submitButton = $('createColonySubmit');
  submitButton.disabled = true;
  $('createColonyError').hidden = true;
  try {
    const response = await fetch('/api/colonies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(colony)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Kolonie konnte nicht angelegt werden.');
    colonies.push(result.colony);
    selectedColony = result.colony;
    selectedCategory = 'general';
    enableWorkspace();
    createColonyDialog.close();
    selectCategory('general');
    $('draftStatus').className = 'draft-status success';
    $('draftStatus').textContent = `Kolonie „${result.colony.name}“ wurde angelegt.`;
  } catch (error) {
    $('createColonyError').textContent = error.message;
    $('createColonyError').hidden = false;
  } finally {
    submitButton.disabled = false;
  }
}

async function updateColonyMetadata(name) {
  const colony = colonies.find((item) => item.id === editingColonyId);
  if (!colony) return;
  const sanctuaries = editingSanctuaries || [];
  const metadata = {
    name,
    region: $('newColonyRegion').value.trim(),
    foundation: $('newColonyFoundation').value.trim(),
    abandonment: $('newColonyAbandonment').value.trim(),
    geolocation: geolocationFromForm($('newColonyGeolocation').value, colony.geolocation),
    sanctuaries,
    Excerpts: colony.Excerpts || [],
    nextExcerptReferenceNumber: colony.nextExcerptReferenceNumber,
    sanctuaryListNeedsRefresh: colony.sanctuaryListNeedsRefresh
  };
  const sameSanctuaries = sanctuaries.length === (colony.sanctuaries || []).length
    && sanctuaries.every((sanctuary, index) => sanctuary.id === colony.sanctuaries[index].id && sanctuary.name === colony.sanctuaries[index].name);
  const unchanged = metadata.name === colony.name
    && metadata.region === (colony.region || '')
    && metadata.foundation === (colony.foundation || '')
    && metadata.abandonment === (colony.abandonment || '')
    && JSON.stringify(metadata.geolocation) === JSON.stringify(colony.geolocation || null)
    && sameSanctuaries;
  if (unchanged) {
    createColonyDialog.close();
    editingColonyId = null;
    editingSanctuaries = null;
    return;
  }
  const localExcerpts = colony.Excerpts || [];
  const removedSanctuaryIds = new Set((colony.sanctuaries || [])
    .map((sanctuary) => sanctuary.id)
    .filter((sanctuaryId) => !sanctuaries.some((sanctuary) => sanctuary.id === sanctuaryId)));
  const submitButton = $('createColonySubmit');
  submitButton.disabled = true;
  $('createColonyError').hidden = true;
  try {
    const response = await fetch(`/api/colonies/${encodeURIComponent(colony.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Koloniemetadaten konnten nicht gespeichert werden.');
    Object.assign(colony, result.colony);
    colony.Excerpts = localExcerpts.map((excerpt) => removedSanctuaryIds.has(excerpt.category)
      ? { ...excerpt, category: null }
      : excerpt);
    if ((colony.Excerpts || []).some((excerpt) => !excerpt.category)) selectedCategory = 'pending';
    else if (!colony.sanctuaries.some((sanctuary) => sanctuary.id === selectedCategory)) selectedCategory = 'general';
    await syncCataloguePreviewWithSanctuaries(colony);
    renderColonies();
    if (selectedColony?.id === colony.id) selectCategory(selectedCategory);
    const preview = generatedCataloguePreviews.get(colony.id);
    (preview?.entries || []).forEach((entry) => {
      entry.site = {
        ...entry.site,
        id: colony.id,
        name: colony.name,
        region: colony.region || '',
        foundation: colony.foundation || '',
        abandonment: colony.abandonment || '',
        geolocation: colony.geolocation || null
      };
    });
    renderColonies();
    createColonyDialog.close();
    if (editingColonyId === colony.id) {
      $('draftStatus').className = 'draft-status success';
      $('draftStatus').textContent = 'Koloniemetadaten wurden in Kolonie und Katalog gespeichert.';
    }
    editingColonyId = null;
  } catch (error) {
    $('createColonyError').textContent = error.message;
    $('createColonyError').hidden = false;
  } finally {
    submitButton.disabled = false;
  }
}

async function deleteColony(id) {
  const colony = colonies.find((item) => item.id === id);
  if (!colony) return;
  const excerptCount = (colony.Excerpts || []).length;
  const sanctuaryCount = (colony.sanctuaries || []).length;
  const detail = `${sanctuaryCount} Heiligtümer und ${excerptCount} Auszüge`;
  if (!window.confirm(`Kolonie „${colony.name}“ mit ${detail} aus dem Arbeitsbereich entfernen? Eine Wiederherstellungskopie bleibt erhalten.`)) return;

  try {
    const response = await fetch(`/api/colonies/${encodeURIComponent(colony.id)}`, { method: 'DELETE' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Kolonie konnte nicht entfernt werden.');
    colonies = colonies.filter((item) => item.id !== id);
    if (selectedColony?.id === id) {
      selectedColony = colonies[0] || null;
      selectedCategory = (selectedColony?.Excerpts || []).some((excerpt) => !excerpt.category) ? 'pending' : 'general';
    }
    if (!selectedColony) {
      renderColonies();
      renderEmptyWorkspace();
    } else {
      selectCategory(selectedCategory);
    }
  } catch (error) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  }
}

function referenceFor(excerpt) {
  const reference = references.find((item) => item.id === excerpt.referenceId) || references.find((item) => item.short === excerpt.source);
  if (!reference) return { short: 'Literaturangabe nicht verknüpft', citation: excerpt.source || 'Keine Literaturangabe verknüpft' };
  return { ...reference, short: String(reference.short || '').trim() || 'Kurzbezeichnung fehlt' };
}

function selectCategory(category) {
  selectedCategory = category;
  selectedExcerptIds = new Set(excerptsForCategory(category)
    .filter((excerpt) => excerpt.selectedForDraft !== false)
    .map((excerpt) => excerpt.id));
  renderColonies();
  $('sanctuaryName').textContent = categoryName(category);
  renderExcerpts();

  const sanctuary = selectedColony.sanctuaries.find((item) => item.id === category);
  const isGeneral = category === 'general';
  const isPending = category === 'pending';
  $('draftBtn').disabled = false;
  $('draftBtn').title = 'Katalogeintrag erstellen oder um fehlende Fakten und Belege ergänzen';
  $('draftBtn').setAttribute('aria-label', $('draftBtn').title);
  $('draftStatus').className = 'draft-status';
  $('draftStatus').textContent = isPending
    ? 'Diese Auszüge sind noch nicht klassifiziert. Aktualisieren ordnet sie anhand der Heiligtumsliste zu; fehlende Heiligtümer werden vorher erkannt.'
    : isGeneral
    ? 'Der Katalogentwurf umfasst alle Heiligtümer und verwendet die ausgewählten Kolonie- und Heiligtumsbelege.'
    : (sanctuary?.catalogueDraft ? 'Ein älterer Entwurf ist vorhanden. Bitte neu generieren, um ihn im bearbeitbaren Format anzuzeigen.' : 'Der Katalogentwurf umfasst alle Heiligtümer und verwendet die ausgewählten passenden Belege.');
  const preview = generatedCataloguePreviews.get(selectedColony.id);
  if (preview?.entries?.length) {
    renderCatalogueDrafts(preview.entries, preview.sourceNumbers);
    if (preview.hasUnsavedChanges) {
      $('draftStatus').textContent = 'Katalogentwurf geändert. Mit „Änderungen speichern“ werden die Änderungen dauerhaft übernommen.';
    } else if (!preview.isPersisted) {
      $('draftStatus').textContent = 'Noch kein Katalog gespeichert. Alle Überschriften sind vorbereitet und können mit Sätzen gefüllt werden.';
    } else if (preview.entries.every((entry) => entry.generationMode === 'manual-empty')) {
      $('draftStatus').textContent = 'Der Katalog ist leer. Alle Abschnittsüberschriften sind vorbereitet.';
    } else {
      $('draftStatus').textContent = 'Gespeicherte Katalogeinträge geladen. Änderungen werden mit „Änderungen speichern“ dauerhaft übernommen.';
    }
  } else {
    const sanctuary = selectedColony.sanctuaries.find((item) => item.id === category);
    renderDraft(sanctuary?.catalogueDraft);
  }
  if (isPending) {
    $('draftStatus').className = 'draft-status';
    $('draftStatus').textContent = 'Diese Auszüge sind noch nicht klassifiziert. Aktualisieren ordnet sie anhand der Heiligtumsliste zu; fehlende Heiligtümer werden vorher erkannt.';
  }
  if (pendingReferencePick) {
    $('draftStatus').className = 'draft-status';
    $('draftStatus').textContent = 'Referenz hinzufügen: Klicken Sie im Belegene-Panel auf den passenden Auszug.';
  }
}

function renderExcerpts() {
  const excerpts = excerptsForCategory(selectedCategory);
  $('excerptList').innerHTML = excerpts.map((excerpt) => {
    const reference = referenceFor(excerpt);
    const pending = !excerpt.category;
    const sourceUrl = safeExternalUrl(reference.url);
    const citation = sourceUrl
      ? `<a class="citation" href="${escapeHtml(sourceUrl)}" title="${escapeHtml(reference.citation)}" target="_blank" rel="noopener noreferrer">${escapeHtml(reference.short)}</a>`
      : `<span class="citation" title="${escapeHtml(reference.citation)}">${escapeHtml(reference.short)}</span>`;
    const categoryChip = pending
      ? '<span class="pending-category">Nicht klassifiziert</span>'
      : `<span class="classified-category">${escapeHtml(categoryName(excerpt.category))}</span>`;
    return `<article class="excerpt ${selectedExcerptIds.has(excerpt.id) ? 'selected' : ''}" data-excerpt-card="${escapeHtml(excerpt.id)}"><div class="excerpt-top"><label><input type="checkbox" data-excerpt="${escapeHtml(excerpt.id)}" ${selectedExcerptIds.has(excerpt.id) ? 'checked' : ''}> <span class="excerpt-id">${escapeHtml(excerpt.id)}</span></label><div class="excerpt-actions"><button class="excerpt-edit icon-btn" data-edit-excerpt="${escapeHtml(excerpt.id)}" title="Auszug bearbeiten" aria-label="Auszug bearbeiten"><i class="ti ti-pencil" aria-hidden="true"></i></button><button class="excerpt-delete icon-btn danger" data-delete-excerpt="${escapeHtml(excerpt.id)}" title="Auszug löschen" aria-label="Auszug löschen"><i class="ti ti-x" aria-hidden="true"></i></button></div></div><p>${escapeHtml(excerpt.text || excerpt.was || '')}</p><div class="excerpt-meta">${excerpt.date ? `<span class="excerpt-created-date">${escapeHtml(excerpt.date)}</span><span>·</span>` : ''}${citation}<span>·</span>${excerpt.webResearch ? '<span>Webquelle</span>' : `<span>S. ${escapeHtml(excerpt.pages || 'nicht angegeben')}</span>`}${categoryChip}</div></article>`;
  }).join('') || '<div class="draft-status">Noch keine Auszüge in dieser Auswahl. Mit + den ersten Auszug hinzufügen.</div>';

  document.querySelectorAll('[data-excerpt]').forEach((input) => input.addEventListener('change', () => {
    if (input.checked) selectedExcerptIds.add(input.dataset.excerpt);
    else selectedExcerptIds.delete(input.dataset.excerpt);
    input.closest('.excerpt').classList.toggle('selected', input.checked);
    persistCurrentSelection();
  }));
  document.querySelectorAll('[data-edit-excerpt]').forEach((button) => button.addEventListener('click', () => openExcerptEditor(button.dataset.editExcerpt)));
  document.querySelectorAll('[data-delete-excerpt]').forEach((button) => button.addEventListener('click', () => deleteExcerpt(button.dataset.deleteExcerpt)));
}

function selectAllExcerpts() {
  selectedExcerptIds = new Set(excerptsForCategory(selectedCategory).map((excerpt) => excerpt.id));
  persistCurrentSelection();
  renderExcerpts();
}

function deselectExcerpts() {
  selectedExcerptIds.clear();
  persistCurrentSelection();
  renderExcerpts();
}

function deleteExcerpt(id) {
  const excerpt = selectedColony.Excerpts.find((item) => item.id === id);
  if (!excerpt || !window.confirm('Diesen Auszug aus der Kolonie löschen?')) return;
  selectedColony.Excerpts = selectedColony.Excerpts.filter((item) => item.id !== id);
  selectedExcerptIds.delete(id);
  persistCurrentSelection();
  renderExcerpts();
  renderColonies();
}

function clearExcerpts() {
  const visible = excerptsForCategory(selectedCategory);
  if (!visible.length || !window.confirm(`Alle ${visible.length} Auszüge in „${categoryName(selectedCategory)}“ löschen? Diese Aktion kann nicht rückgängig gemacht werden.`)) return;
  const ids = new Set(visible.map((item) => item.id));
  selectedColony.Excerpts = selectedColony.Excerpts.filter((item) => !ids.has(item.id));
  selectedExcerptIds.clear();
  persistCurrentSelection();
  renderExcerpts();
  renderColonies();
  $('draftStatus').className = 'draft-status success';
  $('draftStatus').textContent = 'Alle Auszüge dieser Auswahl wurden entfernt.';
}

async function clearCatalogue() {
  const colony = selectedColony;
  if (!colony) return;
  const detail = 'Alle Katalogsätze und Referenzen dieser Kolonie werden entfernt. Die Abschnittsüberschriften bleiben als leere Vorlage erhalten.';
  if (!window.confirm(`Gesamten Katalog von „${colony.name}“ leeren?\n\n${detail}`)) return;

  const button = $('clearCatalogueBtn');
  button.disabled = true;
  pendingReferencePick = null;
  $('excerptList').classList.remove('pick-reference-mode');
  try {
    const entries = (colony.sanctuaries || []).map((sanctuary) => emptyCatalogueEntry(colony, sanctuary));
    const response = await fetch('/api/catalogue/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteId: colony.id, entries })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Der Katalog konnte nicht geleert werden.');
    const savedEntries = result.catalogue.entries.filter((entry) => entry.site.id === colony.id);
    const preview = {
      entries: completeCatalogueEntries(colony, savedEntries),
      sourceNumbers: sourceNumbersForColony(colony, result.catalogue.evidenceSnapshots),
      hasUnsavedChanges: false,
      isPersisted: savedEntries.length > 0
    };
    generatedCataloguePreviews.set(colony.id, preview);
    if (selectedColony?.id === colony.id) {
      renderCatalogueDrafts(preview.entries, preview.sourceNumbers);
      $('draftStatus').className = 'draft-status success';
      $('draftStatus').textContent = 'Der Katalog wurde geleert. Alle Abschnittsüberschriften bleiben als leere Vorlage erhalten.';
    }
  } catch (error) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  } finally {
    button.disabled = !selectedColony;
  }
}

function newCatalogueItemId(prefix) {
  return prefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
}

function claimText(claim, fallback = '') {
  return typeof claim === 'string' ? claim : (claim?.text || fallback);
}

function claimExcerptIds(claim, allowedIds) {
  const ids = typeof claim === 'object' && claim ? claim.excerptIds : [];
  return [...new Set((Array.isArray(ids) ? ids : []).filter((id) => allowedIds.has(id)))];
}

function editableBlock(claim, allowedIds, kind = 'sentence', label = '') {
  const text = claimText(claim);
  return {
    id: newCatalogueItemId('block'),
    kind,
    label,
    text,
    references: claimExcerptIds(claim, allowedIds).map((excerptId) => ({ id: newCatalogueItemId('ref'), excerptId }))
  };
}

function editableFactBlocks(value, allowedIds, label = '') {
  const claims = Array.isArray(value) ? value : (value ? [value] : []);
  return claims.map((claim) => editableBlock(claim, allowedIds, 'sentence', label));
}

function emptyCatalogueBlock(kind = 'sentence', label = '') {
  return { id: newCatalogueItemId('block'), kind, label, text: '', references: [] };
}

function buildEmptyCatalogueDocument() {
  const sections = [];
  const add = (id, heading, style = 'bold', blocks = [emptyCatalogueBlock()], layout = 'facts') => {
    sections.push({ id, key: id, heading, style, layout, blocks });
  };
  add('lage', 'Lage:', 'plain');
  add('datierung', 'Datierung:', 'plain', [emptyCatalogueBlock('date-start', 'Gründung'), emptyCatalogueBlock('date-end', 'Aufgabe')], 'dating');
  add('ausgestaltung', 'Ausgestaltung:');
  add('gottheiten', 'Gottheit(en):', 'italic');
  add('forschungsgeschichte', 'Forschungsgeschichte:', 'italic');
  add('bibliography', 'Grabungsberichte/wichtigste Publikationen:', 'italic');
  add('beschreibungKultplatz', 'Beschreibung des Kultplatzes:');
  add('architektur', 'Architektur:');
  add('zeitVorKoloniegruendung', 'Die Zeit vor der Koloniegründung:', 'italic');
  add('zeitNachKoloniegruendung', 'Die Zeit nach der Koloniegründung:', 'italic');
  add('weihgaben', 'Weihgaben:');
  add('weihgabenVorKoloniegruendung', 'Die Zeit vor der Koloniegründung:', 'italic');
  add('weihgabenNachKoloniegruendung', 'Die Zeit nach der Koloniegründung:', 'italic');
  add('epigraphischeFunde', 'Epigraphische Funde:');
  add('literarischeQuellen', 'Literarische Quellen:');
  add('zuweisung', 'Zuweisung:');
  return { sections };
}

function emptyCatalogueEntry(colony, sanctuary) {
  return {
    entryId: `${colony.id}:${sanctuary.id}`,
    site: { id: colony.id, name: colony.name, region: colony.region || '', foundation: colony.foundation || '', abandonment: colony.abandonment || '', geolocation: colony.geolocation || null },
    sanctuaryId: sanctuary.id,
    sanctuaryName: sanctuary.name,
    sanctuaryCategory: sanctuary.category || '',
    sourceExcerptIds: [],
    generatedAt: null,
    generationMode: 'manual-empty',
    reviewStatus: 'draft',
    patternAssessment: emptyPatternAssessment(),
    document: buildEmptyCatalogueDocument()
  };
}

function completeCatalogueEntries(colony, entries) {
  const byId = new Map(entries.map((entry) => [entry.entryId, entry]));
  return (colony.sanctuaries || []).map((sanctuary) =>
    byId.get(`${colony.id}:${sanctuary.id}`) || emptyCatalogueEntry(colony, sanctuary)
  );
}

async function syncCataloguePreviewWithSanctuaries(colony) {
  const preview = generatedCataloguePreviews.get(colony.id);
  if (!preview) {
    await loadCatalogueForColony(colony.id);
    return;
  }
  const previousIds = new Set((preview.entries || []).map((entry) => entry.entryId));
  const entries = completeCatalogueEntries(colony, preview.entries || []);
  const sanctuariesById = new Map((colony.sanctuaries || []).map((sanctuary) => [sanctuary.id, sanctuary]));
  entries.forEach((entry) => {
    const sanctuary = sanctuariesById.get(entry.sanctuaryId);
    if (!sanctuary) return;
    entry.sanctuaryName = sanctuary.name;
    entry.sanctuaryCategory = sanctuary.category || '';
    entry.site = {
      ...entry.site,
      id: colony.id,
      name: colony.name,
      region: colony.region || '',
      foundation: colony.foundation || '',
      abandonment: colony.abandonment || '',
      geolocation: colony.geolocation || null
    };
  });
  const hasPersistedEntry = preview.isPersisted && entries.some((entry) => previousIds.has(entry.entryId));
  generatedCataloguePreviews.set(colony.id, {
    ...preview,
    entries,
    isPersisted: hasPersistedEntry
  });
  if (selectedColony?.id === colony.id && entries.length) renderCatalogueDrafts(entries, preview.sourceNumbers);
}

function buildCatalogueDocument(draft, sourceExcerpts) {
  const allowedIds = new Set(sourceExcerpts.map((excerpt) => excerpt.id));
  const sections = [];
  const addSection = (id, heading, blocks, style = 'bold', layout = 'facts') => {
    sections.push({ id, key: id, heading, style, layout, blocks });
  };
  const date = draft.datierung || {};
  const dateStart = editableBlock(date.gruendung || { text: 'unbekannt' }, allowedIds, 'date-start', 'Gründung');
  const dateEnd = editableBlock(date.aufgabe || { text: 'unbekannt' }, allowedIds, 'date-end', 'Aufgabe');
  const designFacts = Array.isArray(draft.ausgestaltung) ? draft.ausgestaltung : (draft.ausgestaltung ? [draft.ausgestaltung] : []);
  const summaryIndex = designFacts.findIndex((fact) => claimText(fact).trim());
  const architectureFacts = [
    ...(Array.isArray(draft.architektur) ? draft.architektur : (draft.architektur ? [draft.architektur] : [])),
    ...designFacts.filter((_, index) => index !== summaryIndex)
  ];
  addSection('lage', 'Lage:', [editableBlock(draft.lage || { text: 'Aus den ausgewählten Belegen nicht bestimmbar.' }, allowedIds)], 'plain');
  addSection('datierung', 'Datierung:', [dateStart, dateEnd], 'plain', 'dating');
  addSection('ausgestaltung', 'Ausgestaltung:', summaryIndex >= 0 ? editableFactBlocks([designFacts[summaryIndex]], allowedIds) : []);
  addSection('gottheiten', 'Gottheit(en):', (draft.gottheiten || [{ name: 'unbekannt' }]).map((item) => editableBlock({
    text: item?.name || item?.text || 'unbekannt',
    excerptIds: item?.excerptIds || []
  }, allowedIds)), 'italic');
  addSection('forschungsgeschichte', 'Forschungsgeschichte:', editableFactBlocks(draft.forschungsgeschichte, allowedIds), 'italic');

  const bibliography = new Map();
  sourceExcerpts.forEach((excerpt) => {
    const reference = referenceFor(excerpt);
    const key = reference.id || reference.citation;
    if (!bibliography.has(key)) bibliography.set(key, { citation: reference.citation, excerptIds: [] });
    bibliography.get(key).excerptIds.push(excerpt.id);
  });
  const bibliographyBlocks = [...bibliography.values()].map((item) => editableBlock({
    text: item.citation,
    excerptIds: item.excerptIds
  }, allowedIds, 'bibliography'));
  addSection('bibliography', 'Grabungsberichte/wichtigste Publikationen:', bibliographyBlocks, 'italic');

  addSection('beschreibungKultplatz', 'Beschreibung des Kultplatzes:', editableFactBlocks(draft.beschreibungKultplatz, allowedIds));
  addSection('architektur', 'Architektur:', editableFactBlocks(architectureFacts, allowedIds));
  addSection('zeitVorKoloniegruendung', 'Die Zeit vor der Koloniegründung:', editableFactBlocks(draft.zeitVorKoloniegruendung, allowedIds), 'italic');
  addSection('zeitNachKoloniegruendung', 'Die Zeit nach der Koloniegründung:', editableFactBlocks(draft.zeitNachKoloniegruendung, allowedIds), 'italic');
  const offerings = draft.weihgaben || {};
  addSection('weihgaben', 'Weihgaben:', editableFactBlocks(offerings.beschreibung, allowedIds));
  addSection('weihgabenVorKoloniegruendung', 'Die Zeit vor der Koloniegründung:', editableFactBlocks(offerings.vorKoloniegruendung, allowedIds), 'italic');
  addSection('weihgabenNachKoloniegruendung', 'Die Zeit nach der Koloniegründung:', editableFactBlocks(offerings.nachKoloniegruendung, allowedIds), 'italic');

  const epigraphicBlocks = [];
  (draft.epigraphischeFunde || []).forEach((item) => {
    epigraphicBlocks.push(editableBlock(item.nomenklatur || { text: 'Nomenklatur nicht angegeben.' }, allowedIds, 'sentence', 'Nomenklatur'));
    epigraphicBlocks.push(editableBlock(item.inschrift || { text: 'Wortlaut in den ausgewählten Auszügen nicht wiedergegeben.' }, allowedIds, 'inscription', 'Inschrift'));
    if (claimText(item.uebersetzung)) epigraphicBlocks.push(editableBlock(item.uebersetzung, allowedIds, 'sentence', 'Übersetzung'));
    editableFactBlocks(item.erlaeuterung, allowedIds).forEach((block) => epigraphicBlocks.push(block));
  });
  if (!epigraphicBlocks.length) {
    epigraphicBlocks.push(editableBlock({ text: 'Keine epigraphischen Funde in den ausgewählten Auszügen belegt.' }, allowedIds));
  }
  addSection('epigraphischeFunde', 'Epigraphische Funde:', epigraphicBlocks);

  const literary = draft.literarischeQuellen || {};
  const literaryBlocks = literary.keineQuellen || !literary.items?.length
    ? [editableBlock({ text: 'Es gibt keine literarischen Quellen, die sich mit dem Tempel in Verbindung bringen lassen.' }, allowedIds)]
    : editableFactBlocks(literary.items, allowedIds);
  addSection('literarischeQuellen', 'Literarische Quellen:', literaryBlocks);
  addSection('zuweisung', 'Zuweisung:', editableFactBlocks(draft.zuweisung, allowedIds));
  return { sections };
}

function menuMarkup(options, context) {
  const contextAttributes = Object.entries(context).map(([key, value]) =>
    ' data-' + key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()) + '="' + escapeHtml(value) + '"'
  ).join('');
  const items = options.map((option) =>
    '<button type="button" class="catalogue-menu-item" data-menu-action="' + option.action + '"' + contextAttributes + '>' + escapeHtml(option.label) + '</button>'
  ).join('');
  return '<span class="catalogue-menu-anchor"><span class="catalogue-popup-menu" hidden>' + items + '</span></span>';
}

function sectionMenuMarkup(entry, section) {
  return menuMarkup([{ action: 'header-add-sentence', label: 'Satz darunter hinzufügen' }], {
    entryId: entry.entryId,
    sectionId: section.id
  });
}

function sentenceMenuMarkup(entry, section, block) {
  const proposalLabel = block.aiCorrectionFor ? 'Korrektur' : 'Vorschlag';
  const options = block.aiReviewStatus === 'pending'
    ? [
        { action: 'review-sentence-keep', label: 'Text beibehalten' },
        { action: 'review-sentence-delete', label: 'Fehlerhaften Satz löschen' },
        { action: 'sentence-add-above', label: 'Satz darüber hinzufügen' },
        { action: 'sentence-add-below', label: 'Satz darunter hinzufügen' },
        { action: 'sentence-delete', label: 'Satz löschen' },
        { action: 'sentence-add-reference', label: 'Referenz hinzufügen' }
      ]
    : block.aiProposalStatus === 'pending'
    ? [
        { action: 'proposal-sentence-accept', label: proposalLabel + ' übernehmen' },
        { action: 'proposal-sentence-reject', label: proposalLabel + ' verwerfen' },
        { action: 'sentence-add-above', label: 'Satz darüber hinzufügen' },
        { action: 'sentence-add-below', label: 'Satz darunter hinzufügen' },
        { action: 'sentence-delete', label: 'Satz löschen' },
        { action: 'sentence-add-reference', label: 'Referenz hinzufügen' }
      ]
    : [
    { action: 'sentence-add-above', label: 'Satz darüber hinzufügen' },
    { action: 'sentence-add-below', label: 'Satz darunter hinzufügen' },
    { action: 'sentence-delete', label: 'Satz löschen' },
    { action: 'sentence-add-reference', label: 'Referenz hinzufügen' }
      ];
  options.push({ action: 'sentence-check-excerpts', label: 'Mit Auszügen abgleichen' });
  return menuMarkup(options, { entryId: entry.entryId, sectionId: section.id, blockId: block.id });
}

function referenceMenuMarkup(entry, section, block, reference) {
  const options = reference.aiReviewStatus === 'pending'
    ? [
        { action: 'review-reference-keep', label: 'Beleg beibehalten' },
        { action: 'review-reference-delete', label: 'Fehlerhaften Beleg entfernen' },
        { action: 'reference-add-before', label: 'Referenz davor hinzufügen' },
        { action: 'reference-add-after', label: 'Referenz danach hinzufügen' },
        { action: 'reference-delete', label: 'Referenz löschen' }
      ]
    : reference.aiProposalStatus === 'pending'
    ? [
        { action: 'proposal-reference-accept', label: 'Beleg übernehmen' },
        { action: 'proposal-reference-reject', label: 'Beleg verwerfen' },
        { action: 'reference-add-before', label: 'Referenz davor hinzufügen' },
        { action: 'reference-add-after', label: 'Referenz danach hinzufügen' },
        { action: 'reference-delete', label: 'Referenz löschen' }
      ]
    : [
    { action: 'reference-add-before', label: 'Referenz davor hinzufügen' },
    { action: 'reference-add-after', label: 'Referenz danach hinzufügen' },
    { action: 'reference-delete', label: 'Referenz löschen' }
      ];
  options.push({ action: 'reference-check-excerpts', label: 'Mit Auszügen abgleichen' });
  return menuMarkup(options, {
    entryId: entry.entryId,
    sectionId: section.id,
    blockId: block.id,
    referenceId: reference.id
  });
}

function blockReferencesMarkup(entry, section, block, sourceNumbers) {
  if (!block.references?.length) return '';
  const refs = block.references.map((reference) => {
    const number = sourceNumbers.get(reference.excerptId);
    if (!number && !reference.footnoteText) return '';
    const link = number
      ? '<button type="button" class="excerpt-reference-link" data-excerpt-ref="' + escapeHtml(reference.excerptId) + '" aria-label="Auszug ' + number + ' anzeigen">' + number + '</button>'
      : '<span class="unlinked-reference" title="' + escapeHtml(reference.footnoteText) + '">†</span>';
    const proposalClass = reference.aiReviewStatus === 'pending' ? ' catalogue-ai-issue-reference' : (reference.aiProposalStatus === 'pending' ? ' catalogue-ai-proposal-reference' : '');
    const title = reference.aiReviewStatus === 'pending' && reference.aiIssueReason ? ' title="' + escapeHtml(reference.aiIssueReason) + '"' : '';
    return '<span class="catalogue-inline-reference' + proposalClass + '" data-context-menu="reference"' + title + '>' + link + referenceMenuMarkup(entry, section, block, reference) + '</span>';
  }).filter(Boolean);
  return refs.length ? '<div class="excerpt-citations"><span class="citation-bracket">[</span>' + refs.join('<span class="citation-comma">, </span>') + '<span class="citation-bracket">]</span></div>' : '';
}

function renderEditableBlock(entry, section, block, sourceNumbers, inline = false) {
  const omitLabel = block.label === 'Erläuterung';
  const compactLabel = ['Nomenklatur', 'Übersetzung', 'Gründung', 'Aufgabe'].includes(block.label);
  const label = block.label && !omitLabel
    ? '<strong class="catalogue-block-label' + (compactLabel ? ' catalogue-block-label-muted' : '') + '">' + escapeHtml(block.label) + (block.label.endsWith(':') ? '' : ':') + '</strong> '
    : '';
  const proposalClass = block.aiReviewStatus === 'pending' ? ' catalogue-ai-issue' : (block.aiProposalStatus === 'pending' ? ' catalogue-ai-proposal' : '');
  const issueTitle = block.aiReviewStatus === 'pending' && block.aiIssueReason ? ' title="' + escapeHtml(block.aiIssueReason) + '"' : '';
  const editable = '<span class="catalogue-editable-text' + proposalClass + '" contenteditable="true" role="textbox" aria-multiline="false" data-entry-id="' + escapeHtml(entry.entryId) + '" data-section-id="' + escapeHtml(section.id) + '" data-block-id="' + escapeHtml(block.id) + '" data-placeholder="Satz eingeben"' + issueTitle + '>' + escapeHtml(block.text || '') + '</span>';
  const refs = blockReferencesMarkup(entry, section, block, sourceNumbers);
  const menu = sentenceMenuMarkup(entry, section, block);
  if (block.kind === 'inscription') {
    return '<div class="inscription-bubble"><span class="inscription-label">' + escapeHtml(block.label || 'Inschrift') + '</span><div class="inscription-bubble-body"><div class="catalogue-sentence-row catalogue-context-block" data-context-menu="sentence">' + editable + menu + '</div>' + refs + '</div></div>';
  }
  const className = inline ? 'catalogue-date-item' : 'catalogue-block-group';
  return '<div class="' + className + '"><div class="catalogue-sentence-row catalogue-context-block" data-context-menu="sentence">' + label + editable + menu + '</div>' + refs + '</div>';
}

function renderDocumentSection(entry, section, sourceNumbers) {
  const heading = '<div class="catalogue-section-heading" data-context-menu="header"><h4 class="' + escapeHtml(section.style || 'bold') + '">' + escapeHtml(section.heading) + '</h4>' + sectionMenuMarkup(entry, section) + '</div>';
  let body;
  if (section.layout === 'dating') {
    body = '<div class="catalogue-dating-row">' + section.blocks.map((block) =>
      (block.kind === 'date-end' ? '<span class="catalogue-date-separator">–</span>' : '') +
      renderEditableBlock(entry, section, block, sourceNumbers, block.kind === 'date-start' || block.kind === 'date-end')
    ).join('') + '</div>';
  } else {
    body = section.blocks.map((block) => renderEditableBlock(entry, section, block, sourceNumbers)).join('');
  }
  return '<section class="catalogue-section" data-entry-id="' + escapeHtml(entry.entryId) + '" data-section-id="' + escapeHtml(section.id) + '">' + heading + body + '</section>';
}

function catalogueEntryMarkup(entry, sourceNumbers) {
  const sections = entry.document?.sections || [];
  return '<section class="catalogue-entry-preview"><h3>' + escapeHtml(entry.sanctuaryName) + '</h3>' +
    sections.map((section) => renderDocumentSection(entry, section, sourceNumbers)).join('') +
    '</section>';
}

function renderDraft(draft) {
  $('draftFields').innerHTML = '';
}

function renderCatalogueDrafts(entries, sourceNumbers) {
  $('draftFields').innerHTML = entries.map((entry) => catalogueEntryMarkup(entry, sourceNumbers)).join('');
}

function catalogueTarget(entryId, sectionId, blockId = null) {
  const preview = generatedCataloguePreviews.get(selectedColony?.id);
  const entry = preview?.entries.find((item) => item.entryId === entryId);
  const section = entry?.document.sections.find((item) => item.id === sectionId);
  const block = section?.blocks.find((item) => item.id === blockId);
  return { preview, entry, section, block };
}

function closeCatalogueMenus() {
  document.querySelectorAll('.catalogue-popup-menu:not([hidden])').forEach((menu) => {
    menu.hidden = true;
    menu.classList.remove('opens-up');
  });
}

function openCatalogueMenu(menu, pointerX = null, alignFromPointer = false) {
  if (!menu) return;
  closeCatalogueMenus();
  menu.hidden = false;
  menu.style.left = '';
  menu.style.right = '';
  if (alignFromPointer && pointerX !== null) {
    const anchor = menu.parentElement;
    const anchorRect = anchor.getBoundingClientRect();
    const panelRect = $('draftFields').getBoundingClientRect();
    const menuWidth = menu.getBoundingClientRect().width;
    const gap = 8;
    let left = pointerX + gap;
    if (left + menuWidth > panelRect.right - gap) left = pointerX - menuWidth - gap;
    left = Math.max(panelRect.left + gap, Math.min(left, panelRect.right - menuWidth - gap));
    menu.style.left = `${left - anchorRect.left}px`;
    menu.style.right = 'auto';
  }
  requestAnimationFrame(() => {
    const menuRect = menu.getBoundingClientRect();
    const panelRect = $('draftFields').getBoundingClientRect();
    if (menuRect.bottom > panelRect.bottom - 8) menu.classList.add('opens-up');
  });
}

function rerenderCatalogue(focusSectionId = '', focusBlockId = '') {
  const preview = generatedCataloguePreviews.get(selectedColony?.id);
  if (!preview) return;
  renderCatalogueDrafts(preview.entries, preview.sourceNumbers);
  if (!focusBlockId) return;
  const editor = [...$('draftFields').querySelectorAll('.catalogue-editable-text')].find((item) =>
    item.dataset.sectionId === focusSectionId && item.dataset.blockId === focusBlockId
  );
  if (!editor) return;
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function markCataloguePreviewEdited() {
  const preview = generatedCataloguePreviews.get(selectedColony?.id);
  if (preview) preview.hasUnsavedChanges = true;
  $('draftStatus').className = 'draft-status';
  $('draftStatus').textContent = 'Katalogentwurf geändert. Diese Bearbeitung ist noch nicht in einer Katalogdatei gespeichert.';
}

function createEmptySentence() {
  return editableBlock({ text: '' }, new Set());
}

function emptyPatternAssessment() {
  return {
    preRomanContinuity: { status: 'unreviewed', conclusion: null, evidenceExcerptIds: [] },
    colonialConstruction: { status: 'unreviewed', conclusion: null, evidenceExcerptIds: [] },
    notes: ''
  };
}

function buildEvidenceSnapshots(colony, entries) {
  const excerptIds = new Set();
  (colony.Excerpts || []).filter((excerpt) => excerpt.webResearch).forEach((excerpt) => excerptIds.add(excerpt.id));
  entries.forEach((entry) => {
    (entry.sourceExcerptIds || []).forEach((id) => excerptIds.add(id));
    (entry.document?.sections || []).forEach((section) => section.blocks.forEach((block) => {
      (block.references || []).forEach((reference) => excerptIds.add(reference.excerptId));
    }));
  });
  return (colony.Excerpts || []).flatMap((excerpt, order) => {
    if (!excerptIds.has(excerpt.id)) return [];
    const reference = referenceFor(excerpt);
    return [{
      siteId: colony.id,
      excerptId: excerpt.id,
      referenceNumber: Number(excerpt.referenceNumber) || excerptNumberFromId(colony.id, excerpt.id) || order + 1,
      order,
      category: excerpt.category || 'general',
      text: excerpt.text || excerpt.was || '',
      was: excerpt.was || excerpt.text || '',
      bemerkungen: excerpt.bemerkungen || '',
      pages: excerpt.pages || '',
      source: excerpt.source || '',
      date: excerpt.date || null,
      webResearch: excerpt.webResearch === true,
      sourceUrl: excerpt.webSourceUrl || '',
      reference: {
        id: excerpt.referenceId || null,
        short: reference.short,
        citation: reference.citation,
        abstract: reference.abstract || ''
      }
    }];
  });
}

function beginReferencePick(pick) {
  pendingReferencePick = pick;
  $('excerptList').classList.add('pick-reference-mode');
  $('draftStatus').className = 'draft-status';
  $('draftStatus').textContent = 'Klicken Sie im Belegene-Panel auf den Auszug, der als Referenz eingefügt werden soll.';
}

function applyMenuAction(actionButton) {
  const { entryId, sectionId, blockId, referenceId } = actionButton.dataset;
  const { preview, entry, section, block } = catalogueTarget(entryId, sectionId, blockId);
  if (!preview || !entry || !section) return;
  const focusBlock = (newBlock) => {
    rerenderCatalogue(section.id, newBlock.id);
  };

  if (actionButton.dataset.menuAction === 'header-add-sentence') {
    const newBlock = createEmptySentence();
    section.blocks.unshift(newBlock);
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    focusBlock(newBlock);
    return;
  }

  if (!block) return;
  const action = actionButton.dataset.menuAction;
  if (action === 'review-sentence-keep' || action === 'review-sentence-delete') {
    if (action === 'review-sentence-keep') {
      block.aiReviewStatus = 'kept';
      delete block.aiIssueReason;
    } else {
      section.blocks = section.blocks.filter((item) => item.id !== block.id);
    }
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    rerenderCatalogue(section.id);
    return;
  }
  if (action === 'review-reference-keep' || action === 'review-reference-delete') {
    const reference = block.references.find((item) => item.id === referenceId);
    if (!reference) return;
    if (action === 'review-reference-keep') {
      reference.aiReviewStatus = 'kept';
      delete reference.aiIssueReason;
    } else {
      block.references = block.references.filter((item) => item.id !== referenceId);
    }
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    rerenderCatalogue(section.id);
    return;
  }
  if (action === 'proposal-sentence-accept') {
    delete block.aiProposalStatus;
    delete block.aiCorrectionFor;
    (block.references || []).forEach((reference) => delete reference.aiProposalStatus);
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    rerenderCatalogue(section.id);
    return;
  }
  if (action === 'proposal-sentence-reject') {
    section.blocks = section.blocks.filter((item) => item.id !== block.id);
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    rerenderCatalogue(section.id);
    return;
  }
  if (action === 'proposal-reference-accept' || action === 'proposal-reference-reject') {
    const reference = block.references.find((item) => item.id === referenceId);
    if (!reference) return;
    if (action === 'proposal-reference-accept') delete reference.aiProposalStatus;
    else block.references = block.references.filter((item) => item.id !== referenceId);
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    rerenderCatalogue(section.id);
    return;
  }
  if (action === 'sentence-add-reference') {
    closeCatalogueMenus();
    beginReferencePick({ type: 'sentence', entryId, sectionId, blockId });
    return;
  }
  if (action === 'sentence-add-above' || action === 'sentence-add-below') {
    const newBlock = createEmptySentence();
    const index = section.blocks.findIndex((item) => item.id === block.id);
    section.blocks.splice(index + (action === 'sentence-add-below' ? 1 : 0), 0, newBlock);
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    focusBlock(newBlock);
    return;
  }
  if (action === 'sentence-delete') {
    section.blocks = section.blocks.filter((item) => item.id !== block.id);
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    rerenderCatalogue();
    return;
  }
  if (action === 'reference-add-before' || action === 'reference-add-after') {
    closeCatalogueMenus();
    beginReferencePick({
      type: 'reference',
      entryId,
      sectionId,
      blockId,
      referenceId,
      position: action === 'reference-add-before' ? 'before' : 'after'
    });
    return;
  }
  if (action === 'reference-delete') {
    block.references = block.references.filter((item) => item.id !== referenceId);
    closeCatalogueMenus();
    markCataloguePreviewEdited();
    rerenderCatalogue();
  }
}

function insertPickedExcerpt(excerptId) {
  if (!pendingReferencePick || !selectedColony) return;
  const pick = pendingReferencePick;
  const { preview, entry, section, block } = catalogueTarget(pick.entryId, pick.sectionId, pick.blockId);
  if (!preview || !entry || !section || !block) {
    pendingReferencePick = null;
    $('excerptList').classList.remove('pick-reference-mode');
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = 'Der bearbeitete Satz wurde nicht gefunden. Bitte starten Sie das Hinzufügen der Referenz erneut.';
    return;
  }
  if (!preview.sourceNumbers.has(excerptId)) {
    const excerpt = selectedColony.Excerpts.find((item) => item.id === excerptId);
    const nextNumber = Number(excerpt?.referenceNumber) || excerptNumberFromId(selectedColony.id, excerptId) || Math.max(0, ...preview.sourceNumbers.values()) + 1;
    preview.sourceNumbers.set(excerptId, nextNumber);
  }
  const reference = { id: newCatalogueItemId('ref'), excerptId };
  if (pick.type === 'sentence') {
    block.references.push(reference);
  } else {
    const index = block.references.findIndex((item) => item.id === pick.referenceId);
    if (index < 0) {
      pendingReferencePick = null;
      $('excerptList').classList.remove('pick-reference-mode');
      $('draftStatus').className = 'draft-status error';
      $('draftStatus').textContent = 'Die Bezugsstelle wurde nicht gefunden. Bitte starten Sie das Hinzufügen erneut.';
      return;
    }
    block.references.splice(index + (pick.position === 'after' ? 1 : 0), 0, reference);
  }
  pendingReferencePick = null;
  $('excerptList').classList.remove('pick-reference-mode');
  markCataloguePreviewEdited();
  rerenderCatalogue(section.id, block.id);
}

function handleExcerptReferenceClick(event) {
  if (!pendingReferencePick) return;
  if (event.target.closest('button,input,select,textarea')) return;
  const card = event.target.closest('[data-excerpt-card]');
  if (!card) return;
  event.preventDefault();
  event.stopPropagation();
  insertPickedExcerpt(card.dataset.excerptCard);
}

function catalogueHasContent(entries) {
  return (entries || []).some((entry) => (entry.document?.sections || []).some((section) =>
    (section.blocks || []).some((block) => String(block.text || '').trim() || (block.references || []).some((reference) => reference.excerptId || reference.footnoteText))
  ));
}

function applyCatalogueAugmentations(entry, additions, issues, allowedExcerptIds) {
  const sections = entry.document?.sections || [];
  const sectionByKey = new Map(sections.map((section) => [section.key || section.id, section]));
  const blockById = new Map(sections.flatMap((section) => (section.blocks || []).map((block) => [block.id, block])));
  const addedExcerptIds = new Set();
  let facts = 0;
  let references = 0;
  let flaggedFacts = 0;
  let flaggedReferences = 0;
  let corrections = 0;
  for (const issue of issues || []) {
    const block = blockById.get(issue.blockId);
    if (!block) continue;
    const excerptIds = [...new Set((issue.excerptIds || []).filter((id) => allowedExcerptIds.has(id)))];
    if (!excerptIds.length) continue;
    if (['incorrect_fact', 'incorrect_nomenclature'].includes(issue.type) && !block.aiReviewStatus) {
      block.aiReviewStatus = 'pending';
      block.aiIssueReason = String(issue.reason || 'Ein ausgewählter Auszug widerspricht dieser Aussage.');
      flaggedFacts += 1;
      const correctionText = String(issue.correctionText || '').trim();
      if (correctionText && !sections.some((item) => (item.blocks || []).some((candidate) => candidate.aiCorrectionFor === block.id))) {
        const section = sections.find((item) => (item.blocks || []).some((candidate) => candidate.id === block.id));
        if (section) {
          const correction = {
            id: newCatalogueItemId('block'),
            kind: 'sentence',
            label: issue.type === 'incorrect_nomenclature' ? 'Korrektur der Nomenklatur' : '',
            text: correctionText,
            aiProposalStatus: 'pending',
            aiCorrectionFor: block.id,
            references: excerptIds.map((excerptId) => ({ id: newCatalogueItemId('ref'), excerptId, aiProposalStatus: 'pending' }))
          };
          const index = section.blocks.findIndex((item) => item.id === block.id);
          section.blocks.splice(index + 1, 0, correction);
          blockById.set(correction.id, correction);
          excerptIds.forEach((id) => addedExcerptIds.add(id));
          corrections += 1;
        }
      }
    } else if (issue.type === 'incorrect_reference') {
      const reference = (block.references || []).find((item) => item.id === issue.referenceId);
      if (reference && !reference.aiReviewStatus) {
        reference.aiReviewStatus = 'pending';
        reference.aiIssueReason = String(issue.reason || 'Dieser Auszug belegt die Aussage möglicherweise nicht.');
        flaggedReferences += 1;
      }
      for (const excerptId of [...new Set((issue.replacementExcerptIds || []).filter((id) => allowedExcerptIds.has(id)))]) {
        if ((block.references || []).some((item) => item.excerptId === excerptId)) continue;
        block.references.push({ id: newCatalogueItemId('ref'), excerptId, aiProposalStatus: 'pending' });
        addedExcerptIds.add(excerptId);
        references += 1;
      }
    }
  }
  for (const addition of additions || []) {
    const excerptIds = [...new Set((addition.excerptIds || []).filter((id) => allowedExcerptIds.has(id)))];
    if (!excerptIds.length) continue;
    if (addition.type === 'missing_reference') {
      const block = blockById.get(addition.blockId);
      if (!block) continue;
      block.references ||= [];
      for (const excerptId of excerptIds) {
        if (block.references.some((reference) => reference.excerptId === excerptId)) continue;
        block.references.push({ id: newCatalogueItemId('ref'), excerptId, aiProposalStatus: 'pending' });
        addedExcerptIds.add(excerptId);
        references += 1;
      }
      continue;
    }
    if (addition.type !== 'new_fact') continue;
    const section = sectionByKey.get(addition.sectionKey);
    const text = String(addition.text || '').trim();
    if (!section || !text) continue;
    const block = {
      id: newCatalogueItemId('block'),
      kind: ['inscription', 'bibliography'].includes(addition.kind) ? addition.kind : 'sentence',
      label: String(addition.label || ''),
      text,
      aiProposalStatus: 'pending',
      references: excerptIds.map((excerptId) => ({ id: newCatalogueItemId('ref'), excerptId, aiProposalStatus: 'pending' }))
    };
    section.blocks ||= [];
    section.blocks.push(block);
    excerptIds.forEach((id) => addedExcerptIds.add(id));
    facts += 1;
  }
  if (facts || references || flaggedFacts || flaggedReferences || corrections) {
    entry.sourceExcerptIds = [...new Set([...(entry.sourceExcerptIds || []), ...addedExcerptIds])];
    entry.generatedAt = new Date().toISOString();
    entry.generationMode = 'openai-augmentation';
    entry.reviewStatus = 'draft';
  }
  return { facts, references, flaggedFacts, flaggedReferences, corrections };
}

async function checkCatalogueItemAgainstExcerpts(actionButton) {
  const { entryId, sectionId, blockId, referenceId } = actionButton.dataset;
  const { preview, entry, section, block } = catalogueTarget(entryId, sectionId, blockId);
  const type = actionButton.dataset.menuAction === 'reference-check-excerpts' ? 'reference' : 'sentence';
  const reference = type === 'reference' ? block?.references?.find((item) => item.id === referenceId) : null;
  if (!selectedColony || !preview || !entry || !section || !block || (type === 'reference' && !reference)) return;

  closeCatalogueMenus();
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = type === 'sentence' ? 'Der Satz wird mit den Auszügen abgeglichen…' : 'Der Beleg wird mit dem Satz und den Auszügen abgeglichen…';
  try {
    await selectionWriteQueue;
    const relevantCategories = new Set([null, undefined, '', 'general', entry.sanctuaryId]);
    const excerptPool = (selectedColony.Excerpts || []).filter((excerpt) => relevantCategories.has(excerpt.category));
    const excerptIds = new Set(excerptPool.map((excerpt) => excerpt.id));
    const linkedIds = (block.references || []).map((item) => item.excerptId).filter(Boolean);
    if (reference?.excerptId && !excerptIds.has(reference.excerptId)) {
      const linkedExcerpt = selectedColony.Excerpts.find((item) => item.id === reference.excerptId);
      if (linkedExcerpt) {
        excerptPool.push(linkedExcerpt);
        excerptIds.add(linkedExcerpt.id);
      }
    }
    const excerpts = excerptPool.map((excerpt) => ({
      id: excerpt.id,
      text: excerpt.text || excerpt.was || '',
      bemerkungen: excerpt.bemerkungen || '',
      source: excerpt.source || '',
      pages: excerpt.pages || ''
    }));
    const response = await fetch('/api/check-catalogue-item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type,
        block: { id: block.id, text: block.text || '', label: block.label || '', kind: block.kind || 'sentence' },
        reference: reference ? { id: reference.id, excerptId: reference.excerptId || null, footnoteText: reference.footnoteText || '' } : null,
        attachedExcerptIds: linkedIds,
        excerpts
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Prüfung des Katalogelements ist fehlgeschlagen.');

    if (result.status === 'inconclusive') {
      $('draftStatus').className = 'draft-status';
      $('draftStatus').textContent = `Keine sichere Prüfung möglich: ${result.reason || 'Es liegen nicht genügend passende Auszüge vor.'}`;
      return;
    }

    const previewExcerptIds = new Set(excerptPool.map((excerpt) => excerpt.id));
    const addSuggestedReference = (targetBlock, excerptId) => {
      if (!previewExcerptIds.has(excerptId) || (targetBlock.references || []).some((item) => item.excerptId === excerptId)) return false;
      targetBlock.references ||= [];
      targetBlock.references.push({ id: newCatalogueItemId('ref'), excerptId, aiProposalStatus: 'pending' });
      return true;
    };
    if (result.status === 'supported') {
      const reviewedItem = type === 'sentence' ? block : reference;
      if (reviewedItem.aiReviewStatus === 'pending') {
        reviewedItem.aiReviewStatus = 'kept';
        delete reviewedItem.aiIssueReason;
        markCataloguePreviewEdited();
        rerenderCatalogue(section.id);
      }
      $('draftStatus').className = 'draft-status success';
      $('draftStatus').textContent = type === 'sentence'
        ? 'AI-Prüfung abgeschlossen: Die Aussage ist durch die verknüpften Belege gestützt; in den Auszügen wurde kein Widerspruch gefunden.'
        : 'AI-Prüfung abgeschlossen: Der Auszug stützt mindestens eine Aussage im zugehörigen Satz.';
      return;
    }

    if (type === 'sentence') {
      block.aiReviewStatus = 'pending';
      block.aiIssueReason = String(result.reason || 'Die Aussage ist nicht vollständig belegt oder ein Auszug widerspricht ihr.');
      let addedReferences = 0;
      const addedExcerptIds = [];
      for (const excerptId of result.missingReferenceExcerptIds || []) {
        if (addSuggestedReference(block, excerptId)) {
          addedReferences += 1;
          addedExcerptIds.push(excerptId);
        }
      }
      const correctionText = String(result.correctionText || '').trim();
      const hasCorrection = section.blocks.some((item) => item.aiCorrectionFor === block.id);
      if (correctionText && !hasCorrection) {
        const correctionIds = [...new Set((result.evidenceExcerptIds || []).filter((id) => previewExcerptIds.has(id)))];
        if (correctionIds.length) {
          const correction = {
            id: newCatalogueItemId('block'),
            kind: 'sentence',
            label: '',
            text: correctionText,
            aiProposalStatus: 'pending',
            aiCorrectionFor: block.id,
            references: correctionIds.map((excerptId) => ({ id: newCatalogueItemId('ref'), excerptId, aiProposalStatus: 'pending' }))
          };
          section.blocks.splice(section.blocks.findIndex((item) => item.id === block.id) + 1, 0, correction);
          addedExcerptIds.push(...correctionIds);
        }
      }
      entry.sourceExcerptIds = [...new Set([...(entry.sourceExcerptIds || []), ...addedExcerptIds])];
      markCataloguePreviewEdited();
      rerenderCatalogue(section.id);
      $('draftStatus').className = 'draft-status error';
      $('draftStatus').textContent = `Die Prüfung hat einen unbelegten oder widersprochenen Sachverhalt gefunden: ${result.reason || 'Bitte den rot markierten Satz prüfen.'}${addedReferences ? ` ${addedReferences} passende Belegvorschläge wurden ergänzt.` : ''}${correctionText ? ' Ein Korrekturvorschlag steht direkt darunter.' : ''} Änderungen bitte speichern.`;
      return;
    }

    reference.aiReviewStatus = 'pending';
    reference.aiIssueReason = String(result.reason || 'Der Auszug stützt keine Aussage im zugehörigen Satz.');
    let replacements = 0;
    const replacementIds = [];
    let insertionIndex = Math.max(0, block.references.findIndex((item) => item.id === reference.id) + 1);
    for (const excerptId of result.replacementExcerptIds || []) {
      if (!previewExcerptIds.has(excerptId) || block.references.some((item) => item.excerptId === excerptId)) continue;
      block.references.splice(insertionIndex, 0, { id: newCatalogueItemId('ref'), excerptId, aiProposalStatus: 'pending' });
      insertionIndex += 1;
      replacements += 1;
      replacementIds.push(excerptId);
    }
    entry.sourceExcerptIds = [...new Set([...(entry.sourceExcerptIds || []), ...replacementIds])];
    markCataloguePreviewEdited();
    rerenderCatalogue(section.id);
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = `Der Beleg stützt den zugehörigen Satz nicht eindeutig: ${result.reason || 'Bitte den rot markierten Beleg prüfen.'}${replacements ? ` ${replacements} mögliche Ersatzbelege wurden ergänzt.` : ''} Änderungen bitte speichern.`;
  } catch (error) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  }
}

async function augmentExistingCatalogue(colony, sanctuaries, selectedExcerpts) {
  const preview = generatedCataloguePreviews.get(colony.id) || {
    entries: [],
    sourceNumbers: sourceNumbersForColony(colony),
    hasUnsavedChanges: false,
    isPersisted: false
  };
  const entries = completeCatalogueEntries(colony, preview.entries || []);
  const sourceNumbers = preview.sourceNumbers || sourceNumbersForColony(colony);
  const allowedExcerptIds = new Set(selectedExcerpts.map((excerpt) => excerpt.id));
  let addedFacts = 0;
  let addedReferences = 0;
  let flaggedFacts = 0;
  let flaggedReferences = 0;
  let corrections = 0;
  const skipped = [];

  for (let index = 0; index < sanctuaries.length; index += 1) {
    const sanctuary = sanctuaries[index];
    const excerpts = selectedExcerpts.filter((excerpt) =>
      excerpt.category === 'general' || !excerpt.category || excerpt.category === sanctuary.id
    );
    if (!excerpts.length) {
      skipped.push(sanctuary.name);
      continue;
    }
    const entry = entries.find((item) => item.sanctuaryId === sanctuary.id);
    if (!entry) continue;
    $('draftStatus').textContent = `Katalogeintrag ${index + 1} von ${sanctuaries.length} wird auf fehlende Fakten und Belege geprüft: ${sanctuary.name}…`;
    const response = await fetch('/api/augment-catalogue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sanctuary: { ...sanctuary, excerpts }, entry, excerpts })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Der Katalogeintrag für „${sanctuary.name}“ konnte nicht ergänzt werden.`);
    const counts = applyCatalogueAugmentations(entry, result.additions || [], result.issues || [], allowedExcerptIds);
    addedFacts += counts.facts;
    addedReferences += counts.references;
    flaggedFacts += counts.flaggedFacts;
    flaggedReferences += counts.flaggedReferences;
    corrections += counts.corrections;
  }

  const changed = addedFacts > 0 || addedReferences > 0 || flaggedFacts > 0 || flaggedReferences > 0 || corrections > 0;
  generatedCataloguePreviews.set(colony.id, {
    ...preview,
    entries,
    sourceNumbers,
    hasUnsavedChanges: preview.hasUnsavedChanges || changed
  });
  if (selectedColony?.id === colony.id) {
    const correctionSummary = `${flaggedFacts} ${flaggedFacts === 1 ? 'Fakt' : 'Fakten'} und ${flaggedReferences} ${flaggedReferences === 1 ? 'Beleg' : 'Belege'} zur Prüfung markiert`;
    renderCatalogueDrafts(entries, sourceNumbers);
    $('draftStatus').className = changed ? 'draft-status success' : 'draft-status';
    $('draftStatus').textContent = changed
      ? `${addedFacts} fehlende ${addedFacts === 1 ? 'Tatsache' : 'Fakten'} ergänzt, ${addedReferences} zusätzliche Belegverweise eingefügt, ${correctionSummary}${corrections ? ` und ${corrections} Korrektur${corrections === 1 ? '' : 'en'} vorgeschlagen` : ''}. Bitte prüfen und Änderungen speichern.${skipped.length ? ` Keine passenden ausgewählten Belege für: ${skipped.join(', ')}.` : ''}`
      : `Keine fehlenden Fakten oder Belegverweise gefunden.${skipped.length ? ` Keine passenden ausgewählten Belege für: ${skipped.join(', ')}.` : ''}`;
  }
}

async function generateDraft() {
  const colony = selectedColony;
  pendingReferencePick = null;
  $('excerptList').classList.remove('pick-reference-mode');
  const sanctuaries = colony?.sanctuaries || [];
  const selectedExcerpts = (colony?.Excerpts || []).filter((excerpt) => excerpt.selectedForDraft !== false);
  if (!sanctuaries.length) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = 'Für diese Kolonie sind noch keine Heiligtümer angelegt.';
    return;
  }
  if (!selectedExcerpts.length) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = 'Bitte wählen Sie mindestens einen Auszug für den Katalogentwurf aus.';
    return;
  }
  $('draftBtn').disabled = true;
  $('draftBtn').title = 'Der Katalogentwurf wird aus den ausgewählten Auszügen erstellt…';
  $('draftBtn').setAttribute('aria-label', $('draftBtn').title);
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = `Ausgewählte Belege werden für ${sanctuaries.length} Heiligtümer verarbeitet…`;
  try {
    await selectionWriteQueue;
    const existingPreview = generatedCataloguePreviews.get(colony.id);
    if (catalogueHasContent(existingPreview?.entries || [])) {
      await augmentExistingCatalogue(colony, sanctuaries, selectedExcerpts);
      return;
    }
    const sourceNumbers = sourceNumbersForColony(colony);
    const generated = [];
    const skipped = [];
    let mode = 'openai';
    for (let index = 0; index < sanctuaries.length; index += 1) {
      const sanctuary = sanctuaries[index];
      const excerpts = selectedExcerpts.filter((excerpt) =>
        excerpt.category === 'general' || !excerpt.category || excerpt.category === sanctuary.id
      );
      if (!excerpts.length) {
        skipped.push(sanctuary.name);
        continue;
      }
      $('draftStatus').textContent = `Katalogeintrag ${index + 1} von ${sanctuaries.length}: ${sanctuary.name}…`;
      const response = await fetch('/api/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sanctuary: { ...sanctuary, excerpts } })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Der Eintrag für „${sanctuary.name}“ konnte nicht erstellt werden.`);
      mode = result.mode;
      generated.push({
        entryId: colony.id + ':' + sanctuary.id,
        site: {
          id: colony.id,
          name: colony.name,
          region: colony.region || '',
          foundation: colony.foundation || '',
          abandonment: colony.abandonment || '',
          geolocation: colony.geolocation || null
        },
        sanctuaryId: sanctuary.id,
        sanctuaryName: sanctuary.name,
        sanctuaryCategory: sanctuary.category || '',
        sourceExcerptIds: excerpts.map((excerpt) => excerpt.id),
        generatedAt: new Date().toISOString(),
        generationMode: result.mode,
        reviewStatus: 'draft',
        patternAssessment: emptyPatternAssessment(),
        document: buildCatalogueDocument(result.draft, excerpts)
      });
    }
    if (!generated.length) throw new Error('Für keines der Heiligtümer sind passende ausgewählte Auszüge vorhanden.');
    const generatedCount = generated.length;
    const completeEntries = completeCatalogueEntries(colony, generated);
    generatedCataloguePreviews.set(colony.id, {
      entries: completeEntries,
      sourceNumbers,
      hasUnsavedChanges: true,
      isPersisted: false
    });
    const skippedMessage = skipped.length ? ` Kein Eintrag für ${skipped.join(', ')}, da keine passenden ausgewählten Belege vorliegen.` : '';
    if (selectedColony?.id === colony.id) {
      $('draftStatus').className = 'draft-status success';
      $('draftStatus').textContent = `${generatedCount} Katalogeinträge als Entwurf erstellt${mode === 'openai' ? ' – bitte alle Felder und Quellen prüfen' : ' im lokalen Demomodus'}.${skippedMessage}`;
      renderCatalogueDrafts(completeEntries, sourceNumbers);
    }
  } catch (error) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  } finally {
    $('draftBtn').disabled = false;
    $('draftBtn').title = 'Katalogeintrag erstellen oder um fehlende Fakten und Belege ergänzen';
    $('draftBtn').setAttribute('aria-label', $('draftBtn').title);
  }
}

function openExcerptEditor(id = null) {
  editingExcerptId = id;
  const excerpt = selectedColony.Excerpts.find((item) => item.id === id);
  $('excerptDialogTitle').textContent = excerpt ? 'Auszug bearbeiten' : 'Auszug hinzufügen';
  $('excerptWas').value = excerpt?.was ?? excerpt?.text ?? '';
  $('excerptRemarks').value = excerpt?.bemerkungen || '';
  $('excerptPages').value = excerpt?.pages || '';
  $('excerptReference').innerHTML = references.map((reference) => `<option value="${escapeHtml(reference.id)}" ${reference.id === excerpt?.referenceId || reference.short === excerpt?.source ? 'selected' : ''}>${escapeHtml(reference.short)} — ${escapeHtml(reference.citation)}</option>`).join('');
  $('excerptCategory').innerHTML = [
    '<option value="">Nicht klassifiziert</option>',
    `<option value="general" ${excerpt?.category === 'general' ? 'selected' : ''}>Kolonie</option>`,
    ...(selectedColony.sanctuaries || []).map((sanctuary) => `<option value="${escapeHtml(sanctuary.id)}" ${excerpt?.category === sanctuary.id ? 'selected' : ''}>${escapeHtml(sanctuary.name)}</option>`)
  ].join('');
  $('excerptCategoryField').hidden = !excerpt;
  excerptDialog.showModal();
}

function saveExcerpt(event) {
  event.preventDefault();
  const reference = references.find((item) => item.id === $('excerptReference').value);
  if (!reference) return;
  const existing = selectedColony.Excerpts.find((item) => item.id === editingExcerptId);
  const was = $('excerptWas').value.trim();
  const bemerkungen = $('excerptRemarks').value.trim();
  const text = [was, bemerkungen].filter(Boolean).join('\n\n');
  const contentUnchanged = existing && (existing.was ?? existing.text ?? '') === was && (existing.bemerkungen || '') === bemerkungen;
  const identity = existing
    ? { id: existing.id, referenceNumber: Number(existing.referenceNumber) || excerptNumberFromId(selectedColony.id, existing.id) }
    : makeExcerptIdentity(selectedColony);
  const excerpt = {
    ...identity,
    text,
    was,
    bemerkungen,
    referenceId: reference.id,
    source: reference.short,
    pages: $('excerptPages').value.trim(),
    category: existing ? ($('excerptCategory').value || null) : null,
    selectedForDraft: existing?.selectedForDraft !== false,
    date: existing ? existing.date : new Date().toISOString().slice(0, 10)
  };
  if (existing) Object.assign(existing, excerpt);
  else selectedColony.Excerpts.push(excerpt);
  if (!contentUnchanged) selectedColony.sanctuaryListNeedsRefresh = true;
  excerptDialog.close();
  selectedCategory = excerpt.category || 'pending';
  selectCategory(selectedCategory);
}

async function searchSiteLocation() {
  const colony = selectedColony;
  if (!colony) return;
  const button = $('searchLocationBtn');
  button.disabled = true;
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = `Der Standort von ${colony.name} wird mit OpenAI im Web recherchiert…`;
  try {
    const response = await fetch('/api/site-geolocation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colony: { id: colony.id, name: colony.name, region: colony.region || '', foundation: colony.foundation || '', abandonment: colony.abandonment || '' } })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Standortrecherche ist fehlgeschlagen.');
    if (!result.source?.url || !result.locationSummary || !result.excerptText) {
      throw new Error('Die Recherche ergab keinen ausreichend belegten Standort. Es wurde nichts hinzugefügt.');
    }

    const sourceUrl = result.source.url;
    let sourceHost = sourceUrl;
    try { sourceHost = new URL(sourceUrl).hostname.replace(/^www\./, ''); } catch {}
    const today = new Date().toISOString().slice(0, 10);
    const publisher = String(result.source.publisher || sourceHost).trim();
    const author = String(result.source.author || '').trim();
    const publicationDate = String(result.source.publicationDate || '').trim();
    const citation = `${author ? `${author}. ` : ''}${String(result.source.title || sourceHost).trim()}. ${publisher}${publicationDate ? `, ${publicationDate}` : ''}. Online: ${sourceUrl} (abgerufen am ${today}).`;
    let reference = references.find((item) => item.url === sourceUrl);
    if (!reference) {
      reference = {
        id: `ref-web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        short: author || publisher,
        citation,
        abstract: 'Onlinequelle zur recherchierten Lage der Kolonie.',
        url: sourceUrl
      };
      references.push(reference);
    }

    const identity = makeExcerptIdentity(colony);
    const excerptText = String(result.excerptText).trim();
    colony.Excerpts.push({
      ...identity,
      text: excerptText,
      was: excerptText,
      bemerkungen: '',
      referenceId: reference.id,
      source: reference.short,
      pages: '',
      category: 'general',
      selectedForDraft: true,
      date: today,
      webResearch: true,
      webSourceUrl: sourceUrl
    });
    colony.geolocation = {
      summary: String(result.locationSummary).trim(),
      latitude: result.latitude ?? null,
      longitude: result.longitude ?? null,
      confidence: String(result.confidence || 'unbekannt'),
      excerptId: identity.id,
      referenceId: reference.id,
      sourceUrl,
      updatedAt: new Date().toISOString()
    };
    if (selectedColony?.id === colony.id) {
      selectedCategory = 'general';
      selectCategory('general');
      $('draftStatus').className = 'draft-status success';
      $('draftStatus').textContent = 'Standort recherchiert und als Auszug mit Literaturangabe hinzugefügt. Mit „Änderungen speichern“ werden Kolonie, Literatur und Katalogdaten gesichert.';
    }
  } catch (error) {
    if (selectedColony?.id === colony.id) {
      $('draftStatus').className = 'draft-status error';
      $('draftStatus').textContent = error.message;
    }
  } finally {
    button.disabled = !selectedColony;
  }
}

function normalizeCitation(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function referenceShortLabel(citation) {
  const firstPart = String(citation || '').split(',')[0].replace(/\s*[–—-]\s*/g, ' / ').trim();
  const years = [...String(citation || '').matchAll(/\b(?:18|19|20)\d{2}\b/g)].map((match) => match[0]);
  return [firstPart, years.at(-1)].filter(Boolean).join(' ') || 'Neue Literaturangabe';
}

function populatePdfReferenceOptions() {
  const select = $('pdfImportReference');
  select.innerHTML = '<option value="">Literaturangabe auswählen…</option>' + references.map((reference) =>
    '<option value="' + escapeHtml(reference.id) + '">' + escapeHtml(reference.short || 'Ohne Kurzbezeichnung') + ' — ' + escapeHtml(reference.citation || '') + '</option>'
  ).join('');
  const hasReferences = references.length > 0;
  select.disabled = !hasReferences;
  $('startPdfImportBtn').disabled = !hasReferences;
  $('pdfImportReferenceHint').hidden = hasReferences;
}

function chooseSourceFile(event, kind) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || !selectedColony) return;
  if (file.size >= 50_000_000) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = 'Die Datei muss kleiner als 50 MB sein.';
    return;
  }
  const imageMimeByExtension = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
  const extension = file.name.split('.').pop().toLowerCase();
  const mime = kind === 'pdf' ? 'application/pdf' : (file.type || imageMimeByExtension[extension] || '');
  if (kind === 'image' && !['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = 'Das Bild muss als PNG, JPEG oder WebP vorliegen.';
    return;
  }
  pendingSourceFile = file;
  pendingSourceKind = kind;
  pendingSourceMime = mime;
  $('pdfImportFileName').textContent = file.name;
  $('pdfImportError').hidden = true;
  populatePdfReferenceOptions();
  pdfReferenceDialog.showModal();
}

async function startPdfExcerptImport() {
  const file = pendingSourceFile;
  const sourceKind = pendingSourceKind;
  const sourceMime = pendingSourceMime;
  const colony = selectedColony;
  const reference = references.find((item) => item.id === $('pdfImportReference').value);
  const keepOriginalLanguage = $('pdfKeepOriginalLanguage').checked;
  if (!file || !colony) return;
  if (!reference) {
    $('pdfImportError').textContent = 'Bitte wählen Sie eine Literaturangabe für die Auszüge.';
    $('pdfImportError').hidden = false;
    return;
  }

  pdfImportInProgress = true;
  $('startPdfImportBtn').disabled = true;
  $('importPdfBtn').disabled = true;
  $('importImageBtn').disabled = true;
  pdfReferenceDialog.close();
  $('draftStatus').className = 'draft-status loading';
  const sourceLabel = sourceKind === 'image' ? 'Bild' : 'PDF';
  $('draftStatus').textContent = `„${file.name}“ (${sourceLabel}) wird an OpenAI übermittelt. Relevante Auszüge werden ${keepOriginalLanguage ? 'in der Originalsprache' : 'auf Deutsch'} mit Seitenangaben und Bemerkungen extrahiert…`;
  try {
    const response = await fetch('/api/import-' + sourceKind, {
      method: 'POST',
      headers: {
        'Content-Type': sourceMime,
        'X-Colony-Id': colony.id,
        'X-Reference-Id': reference.id,
        'X-Keep-Original-Language': String(keepOriginalLanguage),
        'X-File-Name': encodeURIComponent(file.name)
      },
      body: file
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'PDF-Import fehlgeschlagen.');
    const extracted = Array.isArray(result.excerpts) ? result.excerpts : [];
    if (!extracted.length) throw new Error('Im PDF wurden keine relevanten Informationen zur Kolonie oder zu Heiligtümern erkannt.');

    const importedAt = new Date().toISOString().slice(0, 10);
    const identityAllocator = { ...colony, Excerpts: [...(colony.Excerpts || [])] };
    const imported = extracted.map((item) => {
      const was = String(item.was || item.text || '').trim();
      const identity = makeExcerptIdentity(identityAllocator);
      identityAllocator.Excerpts.push(identity);
      return {
        ...identity,
        text: was,
        was,
        bemerkungen: String(item.bemerkungen || item.comment || '').trim(),
        referenceId: reference.id,
        source: reference.short,
        pages: String(item.pages || item.seiten || '').trim(),
        category: null,
        selectedForDraft: true,
        date: importedAt
      };
    }).filter((excerpt) => excerpt.text);
    if (!imported.length) throw new Error('Die PDF-Auswertung enthielt keine verwertbaren Auszüge.');

    colony.nextExcerptReferenceNumber = identityAllocator.nextExcerptReferenceNumber;
    colony.Excerpts.push(...imported);
    colony.sanctuaryListNeedsRefresh = true;
    if (selectedColony?.id === colony.id) {
      selectedCategory = 'pending';
      selectCategory('pending');
      renderColonies();
    }
    await saveImportedExcerpts(imported.length, `„${file.name}“ mit ${reference.short}`, { deferred: true });
  } catch (error) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  } finally {
    pendingSourceFile = null;
    pdfImportInProgress = false;
    $('startPdfImportBtn').disabled = false;
    $('importPdfBtn').disabled = !selectedColony;
    $('importImageBtn').disabled = !selectedColony;
  }
}

async function importExcerpts(event) {
  const file = event.target.files[0];
  if (!file) return;
  $('importBtn').disabled = true;
  try {
    if (file.name.toLowerCase().endsWith('.docx')) {
      $('draftStatus').className = 'draft-status loading';
      $('draftStatus').textContent = `„${file.name}“ wird gelesen. Die Auszüge bleiben zunächst unklassifiziert…`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
      const response = await fetch('/api/import-docx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64: btoa(binary), colonyId: selectedColony.id })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'DOCX-Import fehlgeschlagen.');
      const blocks = Array.isArray(result.blocks) ? result.blocks : [];
      let referencesChanged = false;
      const imported = [];
      for (const block of blocks) {
        const citation = String(block.reference || '').trim();
        if (!citation && (block.excerpts || []).length) throw new Error('In einem Abschnitt mit Auszügen fehlt die vollständige Literaturangabe. Bitte ergänzen Sie diese in der DOCX-Datei.');
        let reference = references.find((item) => normalizeCitation(item.citation) === normalizeCitation(citation));
        if (!reference) {
          reference = { id: `ref-import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, short: referenceShortLabel(citation), citation, abstract: '' };
          references.push(reference);
          referencesChanged = true;
        }
        const abstract = String(block.abstract || '').trim();
        if (abstract && !String(reference.abstract || '').includes(abstract)) {
          reference.abstract = [reference.abstract, abstract].filter(Boolean).join('\n\n');
          referencesChanged = true;
        }
        for (const item of block.excerpts || []) {
          const identity = makeExcerptIdentity(selectedColony, item.id);
          imported.push({
            ...identity,
            text: item.text || '',
            was: item.was ?? item.text ?? '',
            bemerkungen: item.bemerkungen || '',
            referenceId: reference.id,
            source: reference.short,
            pages: item.pages || '',
            category: null,
            selectedForDraft: true,
            date: new Date().toISOString().slice(0, 10)
          });
        }
      }
      if (referencesChanged) {
        const saveReferenceResponse = await fetch('/api/references', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ references }) });
        if (!saveReferenceResponse.ok) throw new Error('Die Literaturangaben konnten nicht gespeichert werden.');
      }
      if (!imported.length) throw new Error('In der DOCX-Datei wurden keine Auszüge in den Tabellen gefunden.');
      selectedColony.Excerpts.push(...imported);
      selectedColony.sanctuaryListNeedsRefresh = true;
      const sanctuaryResult = await updateSanctuaryListFromImportedEvidence(selectedColony);
      selectCategory('pending');
      await saveImportedExcerpts(imported.length, `„${file.name}“`, sanctuaryResult);
      return;
    }

    const importedFile = JSON.parse(await file.text());
    const entries = Array.isArray(importedFile) ? importedFile : (importedFile.Excerpts || importedFile.excerpts);
    if (!Array.isArray(entries)) throw new Error('Der Import erwartet eine Liste von Auszügen oder ein Objekt mit „Excerpts“.');
    const imported = entries.map((item) => ({
      ...makeExcerptIdentity(selectedColony, item.id), text: item.text || '', was: item.was ?? item.text ?? '', bemerkungen: item.bemerkungen || '', referenceId: item.referenceId,
      source: item.source || '', pages: item.pages || '', date: item.date || new Date().toISOString().slice(0, 10),
      category: null,
      selectedForDraft: item.selectedForDraft !== false
    }));
    selectedColony.Excerpts.push(...imported);
    selectedColony.sanctuaryListNeedsRefresh = true;
    const sanctuaryResult = await updateSanctuaryListFromImportedEvidence(selectedColony);
    selectCategory('pending');
    await saveImportedExcerpts(imported.length, `„${file.name}“`, sanctuaryResult);
  } catch (error) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  } finally {
    $('importBtn').disabled = false;
    event.target.value = '';
  }
}

async function saveImportedExcerpts(count, sourceLabel, sanctuaryResult) {
  $('saveBtn').disabled = true;
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = 'Importierte Auszüge, Heiligtümer und Literatur werden gespeichert…';
  try {
    await saveChanges();
  } catch (error) {
    throw new Error(`Der Import wurde übernommen, konnte aber nicht gespeichert werden: ${error.message}`);
  } finally {
    $('saveBtn').disabled = !selectedColony;
  }
  $('draftStatus').className = 'draft-status success';
  $('draftStatus').textContent = sanctuaryResult?.deferred
    ? `${count} Auszüge aus ${sourceLabel} wurden gespeichert und bleiben unklassifiziert. Mit „Aktualisieren“ werden zuerst die Heiligtümer erkannt und danach die Auszüge zugeordnet.`
    : `${count} Auszüge aus ${sourceLabel} wurden gespeichert und bleiben unklassifiziert. ${sanctuaryDiscoverySummary(sanctuaryResult)} Mit Aktualisieren werden sie zugeordnet.`;
}

function createCatalogueEntriesFromImport(result, colony) {
  const entries = [];
  for (const importedEntry of result.entries || []) {
    const sanctuary = colony.sanctuaries.find((item) => item.id === importedEntry.sanctuaryId);
    if (!sanctuary) continue;
    const entry = emptyCatalogueEntry(colony, sanctuary);
    const sourceExcerptIds = new Set();
    const sectionByKey = new Map(entry.document.sections.map((section) => [section.key, section]));
    for (const importedSection of importedEntry.sections || []) {
      const section = sectionByKey.get(importedSection.key);
      if (!section) continue;
      const blocks = [];
      for (const importedBlock of importedSection.blocks || []) {
        const block = {
          id: newCatalogueItemId('block'),
          kind: importedBlock.kind || 'sentence',
          label: importedBlock.label || '',
          text: String(importedBlock.text || ''),
          references: []
        };
        for (const importedReference of importedBlock.references || []) {
          const excerptIds = [...new Set(importedReference.excerptIds || [])]
            .filter((id) => colony.Excerpts.some((excerpt) => excerpt.id === id));
          if (excerptIds.length) {
            excerptIds.forEach((excerptId) => {
              sourceExcerptIds.add(excerptId);
              block.references.push({
                id: newCatalogueItemId('ref'),
                excerptId,
                footnoteText: importedReference.footnoteText || '',
                importedFootnoteId: importedReference.footnoteId || ''
              });
            });
          } else if (importedReference.footnoteText) {
            block.references.push({
              id: newCatalogueItemId('ref'),
              excerptId: null,
              footnoteText: importedReference.footnoteText,
              importedFootnoteId: importedReference.footnoteId || ''
            });
          }
        }
        blocks.push(block);
      }
      if (blocks.length) section.blocks = blocks;
    }
    entry.sourceExcerptIds = [...sourceExcerptIds];
    entry.generationMode = 'word-import-openai';
    entry.generatedAt = new Date().toISOString();
    entries.push(entry);
  }
  return entries;
}

function castImportedCatalogueEntry(existing, imported) {
  if (!existing?.document?.sections?.length) return imported;
  const importedSections = new Map((imported.document?.sections || []).map((section) => [section.key || section.id, section]));
  const sections = existing.document.sections.map((section) => {
    const incoming = importedSections.get(section.key || section.id);
    if (!incoming) return section;
    const hasImportedContent = (incoming.blocks || []).some((block) =>
      String(block.text || '').trim() || (block.references || []).length
    );
    return hasImportedContent ? { ...section, blocks: incoming.blocks } : section;
  });
  return {
    ...existing,
    sourceExcerptIds: imported.sourceExcerptIds,
    generatedAt: imported.generatedAt,
    generationMode: imported.generationMode,
    reviewStatus: 'draft',
    document: { ...existing.document, sections }
  };
}

async function importCatalogue(event) {
  const file = event.target.files[0];
  const colony = selectedColony;
  if (!file || !colony) return;
  const button = $('importCatalogueBtn');
  button.disabled = true;
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = `„${file.name}“ wird gelesen und in Katalogfelder eingeordnet…`;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
    const response = await fetch('/api/import-catalogue-docx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: btoa(binary), colony, references })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Der Katalogimport ist fehlgeschlagen.');
    const importedEntries = createCatalogueEntriesFromImport(result, colony);
    if (!importedEntries.length) throw new Error('Die Word-Einträge konnten keinem Heiligtum dieser Kolonie zugeordnet werden.');
    const sourceNumbers = sourceNumbersForColony(colony);
    const existingEntries = generatedCataloguePreviews.get(colony.id)?.entries || [];
    const importedByEntryId = new Map(importedEntries.map((entry) => [entry.entryId, entry]));
    const mergedEntries = existingEntries.map((entry) => {
      const imported = importedByEntryId.get(entry.entryId);
      if (!imported) return entry;
      importedByEntryId.delete(entry.entryId);
      return castImportedCatalogueEntry(entry, imported);
    });
    const existingEntryIds = new Set(mergedEntries.map((entry) => entry.entryId));
    for (const entry of importedByEntryId.values()) {
      if (!existingEntryIds.has(entry.entryId)) mergedEntries.push(entry);
    }
    const entries = completeCatalogueEntries(colony, mergedEntries);
    const preview = { entries, sourceNumbers, hasUnsavedChanges: true, isPersisted: false };
    generatedCataloguePreviews.set(colony.id, preview);
    if (selectedColony?.id === colony.id) {
      renderCatalogueDrafts(entries, sourceNumbers);
      $('draftStatus').className = 'draft-status loading';
      $('draftStatus').textContent = 'Importierte Katalogeinträge werden gespeichert…';
    }
    $('saveBtn').disabled = true;
    try {
      await saveChanges();
    } catch (error) {
      throw new Error(`Der Katalog wurde importiert, konnte aber nicht gespeichert werden: ${error.message}`);
    } finally {
      $('saveBtn').disabled = !selectedColony;
    }
    if (selectedColony?.id === colony.id) {
      $('draftStatus').className = 'draft-status success';
      $('draftStatus').textContent = `${importedEntries.length} Katalogeinträge aus „${file.name}“ wurden importiert und gespeichert. Die vorhandenen Überschriften blieben erhalten.`;
    }
  } catch (error) {
    if (selectedColony?.id === colony.id) {
      $('draftStatus').className = 'draft-status error';
      $('draftStatus').textContent = error.message;
    }
  } finally {
    button.disabled = !selectedColony;
    event.target.value = '';
  }
}

async function exportCatalogue() {
  const colony = selectedColony;
  const preview = generatedCataloguePreviews.get(colony?.id);
  if (!colony || !preview?.entries?.length) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = 'Für diese Kolonie gibt es noch keine Heiligtümer zum Exportieren.';
    return;
  }
  const button = $('exportCatalogueBtn');
  button.disabled = true;
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = 'Der Katalog wird mit Fußnoten als Word-Datei erstellt…';
  try {
    const response = await fetch('/api/export-catalogue-docx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        colony: { id: colony.id, name: colony.name },
        entries: preview.entries,
        excerpts: colony.Excerpts || [],
        references
      })
    });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.error || 'Der Katalogexport ist fehlgeschlagen.');
    }
    const file = await response.blob();
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${colony.name}-Katalog.docx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (selectedColony?.id === colony.id) {
      $('draftStatus').className = 'draft-status success';
      $('draftStatus').textContent = `Der Katalog für ${colony.name} wurde als Word-Datei mit Fußnoten exportiert.`;
    }
  } catch (error) {
    if (selectedColony?.id === colony.id) {
      $('draftStatus').className = 'draft-status error';
      $('draftStatus').textContent = error.message;
    }
  } finally {
    button.disabled = !selectedColony;
  }
}

async function exportExcerpts() {
  if (!selectedColony) return;
  const button = $('exportBtn');
  button.disabled = true;
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = `Alle ${(selectedColony.Excerpts || []).length} Auszüge werden nach Literatur gruppiert und als Word-Datei erstellt…`;
  try {
    await selectionWriteQueue;
    const response = await fetch('/api/export-docx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colony: selectedColony, references })
    });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.error || 'Der Word-Export ist fehlgeschlagen.');
    }
    const file = await response.blob();
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${selectedColony.name}-Auszüge.docx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('draftStatus').className = 'draft-status success';
    $('draftStatus').textContent = `${(selectedColony.Excerpts || []).length} Auszüge wurden als Word-Datei exportiert und nach Literatur gruppiert.`;
  } catch (error) {
    $('draftStatus').className = 'draft-status error';
    $('draftStatus').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function normalizeSanctuaryName(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function addDetectedSanctuaries(colony, names) {
  const knownNames = new Set((colony.sanctuaries || []).map((sanctuary) => normalizeSanctuaryName(sanctuary.name)));
  const knownIds = new Set((colony.sanctuaries || []).map((sanctuary) => sanctuary.id));
  let added = 0;
  for (const rawName of names) {
    const name = String(rawName || '').trim();
    const normalized = normalizeSanctuaryName(name);
    if (!name || knownNames.has(normalized)) continue;
    const slug = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'heiligtum';
    const baseId = `${colony.id}-${slug}`;
    let id = baseId;
    let suffix = 2;
    while (knownIds.has(id)) id = `${baseId}-${suffix++}`;
    colony.sanctuaries.push({ id, name, category: '', location: '', chronology: '', architecture: '', deities: '', preRomanEvidence: '', romanConstructionEvidence: '', interpretation: '', uncertainties: [] });
    knownNames.add(normalized);
    knownIds.add(id);
    added += 1;
  }
  return added;
}

async function updateSanctuaryListFromImportedEvidence(colony) {
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = 'Heiligtümer werden anhand der Auszüge erkannt…';
  try {
    const hadNoSanctuaries = !(colony.sanctuaries || []).length;
    const response = await fetch('/api/identify-sanctuaries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        colony: { name: colony.name, region: colony.region || '' },
        excerpts: (colony.Excerpts || []).map((excerpt) => ({
          id: excerpt.id,
          text: excerpt.text || excerpt.was || '',
          source: referenceFor(excerpt).short
        }))
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Heiligtümer konnten nicht erkannt werden.');
    const names = Array.isArray(result.sanctuaries) ? result.sanctuaries : [];
    const added = addDetectedSanctuaries(colony, names);
    let resetToUnclassified = 0;
    if (hadNoSanctuaries && added) {
      for (const excerpt of colony.Excerpts || []) {
        if (excerpt.category !== 'general') continue;
        excerpt.category = null;
        resetToUnclassified += 1;
      }
    }
    colony.sanctuaryListNeedsRefresh = !names.length && !(colony.sanctuaries || []).length;
    renderColonies();
    await syncCataloguePreviewWithSanctuaries(colony);
    return { added, detected: names.length, resetToUnclassified };
  } catch (error) {
    colony.sanctuaryListNeedsRefresh = true;
    return { added: 0, detected: 0, error: error.message };
  }
}

function sanctuaryDiscoverySummary(result) {
  if (result.error) return `Die Heiligtumserkennung ist fehlgeschlagen: ${result.error}`;
  if (!result.detected) return 'Es wurden keine Heiligtümer erkannt.';
  const discovered = result.added
    ? `${result.added} Heiligtümer erkannt und angelegt.`
    : 'Die vorhandene Heiligtumsliste wurde geprüft.';
  return result.resetToUnclassified
    ? `${discovered} ${result.resetToUnclassified} zuvor als Kolonie markierte Auszüge werden zur Prüfung wieder unklassifiziert.`
    : discovered;
}

async function categorizePendingExcerpts() {
  const colony = selectedColony;
  if (!colony) return;
  const allExcerpts = colony.Excerpts || [];
  const previousSanctuaryCount = (colony.sanctuaries || []).length;
  if (!allExcerpts.length) {
    $('draftStatus').className = 'draft-status';
    $('draftStatus').textContent = 'Importieren oder ergänzen Sie zuerst Auszüge.';
    return;
  }
  $('refreshExcerptsBtn').disabled = true;
  try {
    const hasCultPlaceEvidence = allExcerpts.some((excerpt) => /\b(tempel|heiligtum|kultplatz|tempio|temple|sanctuary|santuario)\b/i.test(excerpt.text || excerpt.was || ''));
    const oldGeneralOnlyClassification = previousSanctuaryCount === 0
      && hasCultPlaceEvidence
      && allExcerpts.length > 0
      && allExcerpts.every((excerpt) => excerpt.category === 'general');
    if (colony.sanctuaryListNeedsRefresh !== false || oldGeneralOnlyClassification) {
      $('draftStatus').className = 'draft-status loading';
      $('draftStatus').textContent = 'OpenAI erkennt zuerst die in den Auszügen genannten Heiligtümer…';
      const identificationResponse = await fetch('/api/identify-sanctuaries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          colony: { name: colony.name, region: colony.region || '' },
          excerpts: allExcerpts.map((excerpt) => ({ id: excerpt.id, text: excerpt.text || excerpt.was || '', source: referenceFor(excerpt).short }))
        })
      });
      const identification = await identificationResponse.json();
      if (!identificationResponse.ok) throw new Error(identification.error || 'Die Heiligtümer konnten nicht erkannt werden.');
      const added = addDetectedSanctuaries(colony, identification.sanctuaries || []);
      renderColonies();
      await syncCataloguePreviewWithSanctuaries(colony);
      if (!(colony.sanctuaries || []).length) {
        if (oldGeneralOnlyClassification) allExcerpts.forEach((excerpt) => { excerpt.category = null; });
        colony.sanctuaryListNeedsRefresh = true;
        selectedCategory = 'pending';
        selectCategory('pending');
        $('draftStatus').className = 'draft-status error';
        $('draftStatus').textContent = 'Es wurden keine Heiligtümer erkannt. Die Auszüge bleiben unklassifiziert. Prüfen Sie die Auszüge und versuchen Sie es erneut.';
        return;
      }
      colony.sanctuaryListNeedsRefresh = false;
      $('draftStatus').textContent = added
        ? `${added} Heiligtümer erkannt. Die noch nicht klassifizierten Auszüge werden jetzt zugeordnet…`
        : 'Heiligtumsliste geprüft. Die noch nicht klassifizierten Auszüge werden jetzt zugeordnet…';
    }

    const pending = allExcerpts.filter((excerpt) => !excerpt.category);
    const classificationTargets = previousSanctuaryCount === 0 && colony.sanctuaries.length
      ? allExcerpts
      : pending;
    if (!classificationTargets.length) {
      if (selectedColony?.id === colony.id) {
        if (selectedCategory === 'pending') selectCategory('general');
        await saveAfterClassification(colony, 'Heiligtumsliste gespeichert. Es gibt keine noch nicht klassifizierten Auszüge.');
      }
      return;
    }
    $('draftStatus').className = 'draft-status loading';
    $('draftStatus').textContent = `${classificationTargets.length} Auszüge werden den Heiligtümern oder der Kolonie zugeordnet…`;
    const response = await fetch('/api/categorize-excerpts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ excerpts: classificationTargets.map(({ id, text, was }) => ({ id, text: text || was || '' })), sanctuaries: colony.sanctuaries.map(({ id, name }) => ({ id, name })) })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Auszüge konnten nicht kategorisiert werden.');
    const categories = new Map((result.categories || []).map((item) => [item.id, item.category]));
    const allowed = new Set(['general', ...colony.sanctuaries.map((item) => item.id), null]);
    let updated = 0;
    let leftUnclassified = 0;
    for (const excerpt of classificationTargets) {
      const category = categories.get(excerpt.id);
      if (!allowed.has(category)) continue;
      excerpt.category = category;
      if (category === null) leftUnclassified += 1;
      else updated += 1;
    }
    if (selectedColony?.id === colony.id) {
      if (leftUnclassified) selectedCategory = 'pending';
      else if (selectedCategory === 'pending') selectedCategory = 'general';
      selectCategory(selectedCategory);
      const status = leftUnclassified
        ? `${updated} Auszüge zugeordnet. ${leftUnclassified} bleiben unklassifiziert, da sie nicht sicher zugeordnet werden konnten. Bitte prüfen Sie die Ergebnisse.`
        : `${updated} Auszüge zugeordnet. Heiligtumsliste und Zuordnungen wurden gespeichert.`;
      await saveAfterClassification(colony, status);
    }
  } catch (error) {
    if (selectedColony?.id === colony.id) {
      $('draftStatus').className = 'draft-status error';
      $('draftStatus').textContent = error.message;
    }
  } finally {
    $('refreshExcerptsBtn').disabled = !selectedColony;
  }
}

async function saveAfterClassification(colony, status) {
  if (selectedColony?.id !== colony.id) return;
  const saveButton = $('saveBtn');
  saveButton.disabled = true;
  $('draftStatus').className = 'draft-status loading';
  $('draftStatus').textContent = 'Klassifizierung und Katalogdaten werden gespeichert…';
  try {
    await saveChanges();
  } catch (error) {
    throw new Error(`Klassifizierung abgeschlossen, aber Speichern fehlgeschlagen: ${error.message}`);
  } finally {
    saveButton.disabled = !selectedColony;
  }
  $('draftStatus').className = 'draft-status success';
  $('draftStatus').textContent = status;
}

function renderReferences() {
  $('referenceList').innerHTML = references.map((reference) => {
    const sourceUrl = safeExternalUrl(reference.url);
    const citation = sourceUrl
      ? `<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(reference.citation)}</a>`
      : `<span>${escapeHtml(reference.citation)}</span>`;
    return `<div class="reference-row"><div><strong>${escapeHtml(reference.short)}</strong>${citation}${reference.abstract ? `<span class="reference-abstract">Abstract: ${escapeHtml(reference.abstract)}</span>` : ''}</div><div class="reference-actions"><button type="button" class="icon-btn" data-edit-reference="${escapeHtml(reference.id)}" aria-label="${escapeHtml(reference.short)} bearbeiten" title="Literaturangabe bearbeiten"><i class="ti ti-pencil" aria-hidden="true"></i></button><button type="button" class="icon-btn danger" data-delete-reference="${escapeHtml(reference.id)}" aria-label="${escapeHtml(reference.short)} löschen" title="Literaturangabe löschen"><i class="ti ti-x" aria-hidden="true"></i></button></div></div>`;
  }).join('') || '<div class="draft-status">Noch keine Literaturangaben vorhanden.</div>';
  document.querySelectorAll('[data-edit-reference]').forEach((button) => button.addEventListener('click', () => editReference(button.dataset.editReference)));
  document.querySelectorAll('[data-delete-reference]').forEach((button) => button.addEventListener('click', () => deleteReference(button.dataset.deleteReference)));
}

async function deleteReference(id) {
  const reference = references.find((item) => item.id === id);
  if (!reference || !window.confirm(`Literaturangabe „${reference.short}“ löschen? Bestehende Auszüge bleiben erhalten, sind danach aber nicht mehr verknüpft.`)) return;
  references = references.filter((item) => item.id !== id);
  await fetch('/api/references', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ references }) });
  renderReferences();
  editReference();
}

function editReference(id = null) {
  const reference = references.find((item) => item.id === id);
  $('referenceEditorTitle').textContent = reference ? 'Literaturangabe bearbeiten' : 'Literaturangabe hinzufügen';
  $('referenceId').value = reference?.id || '';
  $('referenceShort').value = reference?.short || '';
  $('referenceCitation').value = reference?.citation || '';
  $('referenceAbstract').value = reference?.abstract || '';
}

async function saveReference() {
  const id = $('referenceId').value || `ref-${Date.now()}`;
  const previous = references.find((item) => item.id === id);
  const reference = { ...(previous?.url ? { url: previous.url } : {}), id, short: $('referenceShort').value.trim(), citation: $('referenceCitation').value.trim(), abstract: $('referenceAbstract').value.trim() };
  if (!reference.short || !reference.citation) return;
  const index = references.findIndex((item) => item.id === id);
  if (index >= 0) references[index] = reference;
  else references.push(reference);
  await fetch('/api/references', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ references }) });
  renderReferences();
  editReference();
}

async function saveChanges() {
  if (!selectedColony) return;
  await selectionWriteQueue;
  const referenceResponse = await fetch('/api/references', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ references })
  });
  const referenceResult = await referenceResponse.json();
  if (!referenceResponse.ok) throw new Error(referenceResult.error || 'Literaturangaben konnten nicht gespeichert werden.');
  const response = await fetch('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ colonyId: selectedColony.id, colony: selectedColony }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Änderungen konnten nicht gespeichert werden.');
  const preview = generatedCataloguePreviews.get(selectedColony.id);
  const entries = preview?.entries || [];
  const catalogueResponse = await fetch('/api/catalogue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entries: entries.map((entry) => ({
        ...entry,
        reviewStatus: entry.reviewStatus || 'draft',
        patternAssessment: entry.patternAssessment || emptyPatternAssessment()
      })),
      evidenceSnapshots: buildEvidenceSnapshots(selectedColony, entries),
      sites: [{
        id: selectedColony.id,
        name: selectedColony.name,
        region: selectedColony.region || '',
        foundation: selectedColony.foundation || '',
        abandonment: selectedColony.abandonment || '',
        geolocation: selectedColony.geolocation || null
      }]
    })
  });
  const catalogueResult = await catalogueResponse.json();
  if (!catalogueResponse.ok) throw new Error(catalogueResult.error || 'Der Katalog konnte nicht gespeichert werden.');
  if (preview) {
    preview.entries = catalogueResult.catalogue.entries.filter((entry) => entry.site.id === selectedColony.id);
    preview.sourceNumbers = sourceNumbersForColony(selectedColony, catalogueResult.catalogue.evidenceSnapshots);
    preview.hasUnsavedChanges = false;
    preview.isPersisted = true;
    $('draftStatus').className = 'draft-status success';
    $('draftStatus').textContent = `${preview.entries.length} Katalogeinträge und die zugehörigen Belegauszüge wurden dauerhaft in prototype-data/catalogue.json gespeichert.`;
    renderCatalogueDrafts(preview.entries, preview.sourceNumbers);
  } else {
    $('draftStatus').className = 'draft-status success';
    $('draftStatus').textContent = 'Kolonie-, Literatur- und Standortdaten wurden im Katalog gespeichert.';
  }
  $('saveLabel').textContent = preview?.entries?.length ? 'Katalog gespeichert ✓' : (result.saved ? 'Gespeichert ✓' : 'Änderungen speichern');
  setTimeout(() => { $('saveLabel').textContent = 'Änderungen speichern'; }, 1600);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

function safeExternalUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function showAndHighlightExcerpt(excerpt) {
  if (!excerpt || !selectedColony) return;
  selectCategory(excerpt.category || 'general');
  const list = $('excerptList');
  const card = [...list.querySelectorAll('[data-excerpt-card]')].find((item) => item.dataset.excerptCard === excerpt.id);
  if (!card) return;
  document.querySelectorAll('.excerpt.reference-highlight').forEach((item) => item.classList.remove('reference-highlight'));
  const listRect = list.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  list.scrollTo({
    top: list.scrollTop + cardRect.top - listRect.top - Math.max((list.clientHeight - card.clientHeight) / 2, 0),
    behavior: 'smooth'
  });
  card.classList.add('reference-highlight');
  clearTimeout(excerptHighlightTimer);
  excerptHighlightTimer = setTimeout(() => card.classList.remove('reference-highlight'), 5000);
}

$('draftBtn').addEventListener('click', generateDraft);
$('clearCatalogueBtn').addEventListener('click', clearCatalogue);
$('importCatalogueBtn').addEventListener('click', () => $('catalogueImportInput').click());
$('catalogueImportInput').addEventListener('change', importCatalogue);
$('exportCatalogueBtn').addEventListener('click', exportCatalogue);
$('pageSubtitle').addEventListener('click', (event) => {
  const link = event.target.closest('[data-location-excerpt]');
  if (!link || !selectedColony) return;
  const excerpt = selectedColony.Excerpts.find((item) => item.id === link.dataset.locationExcerpt);
  showAndHighlightExcerpt(excerpt);
});
$('draftFields').addEventListener('click', (event) => {
  const menuAction = event.target.closest('[data-menu-action]');
  if (menuAction) {
    if (['sentence-check-excerpts', 'reference-check-excerpts'].includes(menuAction.dataset.menuAction)) {
      checkCatalogueItemAgainstExcerpts(menuAction);
      return;
    }
    applyMenuAction(menuAction);
    return;
  }
  const link = event.target.closest('[data-excerpt-ref]');
  if (!link || !selectedColony) return;
  const excerpt = selectedColony.Excerpts.find((item) => item.id === link.dataset.excerptRef);
  showAndHighlightExcerpt(excerpt);
});
$('draftFields').addEventListener('contextmenu', (event) => {
  const contextTarget = event.target.closest('[data-context-menu]');
  if (!contextTarget) return;
  const menu = contextTarget.querySelector(':scope > .catalogue-menu-anchor > .catalogue-popup-menu');
  if (!menu) return;
  event.preventDefault();
  openCatalogueMenu(menu, event.clientX, contextTarget.dataset.contextMenu === 'reference');
});
$('draftFields').addEventListener('input', (event) => {
  const editor = event.target.closest('.catalogue-editable-text');
  if (!editor) return;
  const { block } = catalogueTarget(editor.dataset.entryId, editor.dataset.sectionId, editor.dataset.blockId);
  if (block) {
    block.text = editor.textContent.replace(/\r\n?/g, '\n');
    markCataloguePreviewEdited();
  }
});
$('excerptList').addEventListener('click', handleExcerptReferenceClick);
document.addEventListener('click', (event) => {
  if (!event.target.closest('.catalogue-popup-menu')) closeCatalogueMenus();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  closeCatalogueMenus();
  if (pendingReferencePick) {
    pendingReferencePick = null;
    $('excerptList').classList.remove('pick-reference-mode');
    $('draftStatus').className = 'draft-status';
    $('draftStatus').textContent = 'Referenzauswahl abgebrochen.';
  }
});
$('saveBtn').addEventListener('click', () => saveChanges().catch((error) => { $('draftStatus').className = 'draft-status error'; $('draftStatus').textContent = error.message; }));
$('updateBtn').addEventListener('click', async () => {
  const button = $('updateBtn');
  const label = button.querySelector('span');
  button.disabled = true;
  label.textContent = 'Update wird installiert …';
  try {
    const response = await fetch('/api/update/apply', { method: 'POST' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Aktualisierung konnte nicht gestartet werden.');
    label.textContent = 'Wird neu gestartet …';
    waitForUpdatedApplication(result.version, button, label);
  } catch (error) {
    window.alert(error.message);
    button.disabled = false;
    label.textContent = 'Update verfügbar';
  }
});

async function waitForUpdatedApplication(expectedVersion, button, label, attempt = 0) {
  if (attempt >= 180) {
    label.textContent = 'Neustart dauert länger – bitte später aktualisieren';
    return;
  }
  try {
    const response = await fetch('/api/update/check', { cache: 'no-store' });
    if (response.ok) {
      const state = await response.json();
      if (state.currentVersion === expectedVersion) {
        window.location.reload();
        return;
      }
    }
  } catch {
    // The server is expected to be offline briefly while its files are replaced.
  }
  label.textContent = 'Wird neu gestartet …';
  window.setTimeout(() => waitForUpdatedApplication(expectedVersion, button, label, attempt + 1), 2000);
}
$('newColonyBtn').addEventListener('click', openCreateColonyDialog);
$('createColonyForm').addEventListener('submit', createColony);
$('addSanctuaryBtn').addEventListener('click', addSanctuaryFromManager);
$('newSanctuaryName').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  addSanctuaryFromManager();
});
$('sanctuaryManagerList').addEventListener('input', (event) => {
  const input = event.target.closest('[data-sanctuary-name]');
  if (!input) return;
  const sanctuary = (editingSanctuaries || []).find((item) => item.id === input.dataset.sanctuaryName);
  if (sanctuary) sanctuary.name = input.value;
});
$('sanctuaryManagerList').addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-sanctuary]');
  if (!button) return;
  editingSanctuaries = (editingSanctuaries || []).filter((item) => item.id !== button.dataset.removeSanctuary);
  renderSanctuaryManager();
});
$('closeCreateColonyBtn').addEventListener('click', cancelColonyDialog);
$('cancelCreateColonyBtn').addEventListener('click', cancelColonyDialog);
$('addExcerptBtn').addEventListener('click', () => openExcerptEditor());
$('searchLocationBtn').addEventListener('click', searchSiteLocation);
$('selectAllExcerptsBtn').addEventListener('click', selectAllExcerpts);
$('deselectExcerptsBtn').addEventListener('click', deselectExcerpts);
$('refreshExcerptsBtn').addEventListener('click', categorizePendingExcerpts);
$('clearExcerptsBtn').addEventListener('click', clearExcerpts);
$('importBtn').addEventListener('click', () => $('importInput').click());
$('importPdfBtn').addEventListener('click', () => $('pdfImportInput').click());
$('importImageBtn').addEventListener('click', () => $('imageImportInput').click());
$('pdfImportInput').addEventListener('change', (event) => chooseSourceFile(event, 'pdf'));
$('imageImportInput').addEventListener('change', (event) => chooseSourceFile(event, 'image'));
$('pdfImportReference').addEventListener('change', () => { $('pdfImportError').hidden = true; });
$('startPdfImportBtn').addEventListener('click', startPdfExcerptImport);
$('cancelPdfImportBtn').addEventListener('click', () => pdfReferenceDialog.close());
$('pdfManageReferencesBtn').addEventListener('click', () => {
  openReferencesAfterPdfClose = true;
  pdfReferenceDialog.close();
});
pdfReferenceDialog.addEventListener('close', () => {
  if (openReferencesAfterPdfClose) {
    openReferencesAfterPdfClose = false;
    referencesDialog.showModal();
    return;
  }
  if (!pdfImportInProgress) pendingSourceFile = null;
});
referencesDialog.addEventListener('close', () => {
  if (!pendingSourceFile) return;
  populatePdfReferenceOptions();
  pdfReferenceDialog.showModal();
});
$('exportBtn').addEventListener('click', exportExcerpts);
$('importInput').addEventListener('change', importExcerpts);
$('excerptForm').addEventListener('submit', saveExcerpt);
$('closeExcerptBtn').addEventListener('click', () => excerptDialog.close());
$('cancelExcerptBtn').addEventListener('click', () => excerptDialog.close());
$('referencesBtn').addEventListener('click', () => { $('referenceShort').removeAttribute('required'); $('referenceCitation').removeAttribute('required'); renderReferences(); editReference(); referencesDialog.showModal(); });
$('tutorialBtn').addEventListener('click', () => $('tutorialDialog').showModal());
$('tutorialDialog').addEventListener('click', (event) => {
  if (event.target === $('tutorialDialog')) $('tutorialDialog').close();
});
$('newReferenceBtn').addEventListener('click', () => { editReference(); $('referenceShort').focus(); });
$('saveReferenceBtn').addEventListener('click', saveReference);
$('importInput').setAttribute('accept', '.docx,.json,application/json');
async function checkForUpdates() {
  try {
    const response = await fetch('/api/update/check', { cache: 'no-store' });
    if (!response.ok) return;
    const update = await response.json();
    if (update.currentVersion) {
      $('appVersionLabel').textContent = `Version ${update.currentVersion}`;
      $('appVersionLabel').title = `Installierte GitHub-Version ${update.currentVersion}`;
    }
    if (!update.available) return;
    const button = $('updateBtn');
    button.hidden = false;
    button.title = `Neue Version ${update.latestVersion} installieren`;
  } catch {
    // Update checking is optional; the local catalogue stays usable offline.
  }
}

async function loadAppVersion() {
  try {
    const response = await fetch('/api/version', { cache: 'no-store' });
    if (!response.ok) return;
    const { version } = await response.json();
    if (!version) return;
    $('appVersionLabel').textContent = `Version ${version}`;
    $('appVersionLabel').title = `Installierte GitHub-Version ${version}`;
  } catch {
    // The local app version remains optional UI metadata.
  }
}

loadAppVersion();
checkForUpdates();
window.setInterval(checkForUpdates, 30 * 60 * 1000);
load().catch((error) => { $('pageTitle').textContent = 'Arbeitsbereich nicht geladen'; $('pageSubtitle').textContent = error.message; });
