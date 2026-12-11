(() => {
  "use strict";

  const DATA_BASE = "https://fbritoferreira.github.io/gta6";
  const TILE_URL = `${DATA_BASE}/tiles/night/{z}/{z},{y},{x}.webp`;
  const FILTERS_KEY = "leonida-map-filters-v5";
  const COMPLETED_KEY = "leonida-map-completed-v1";
  const JOURNEY_COMPLETED_KEY = "leonida-map-journey-completed-v1";
  const QUICK_GROUPS = [
    { id: "gangs", label: "Gang activity", match: /gang|hideout|illegal operation|gang operation/i },
    { id: "banks", label: "Banks", match: /bank|vault/i },
    { id: "jewelry", label: "Jewelry / smash-grabs", match: /jewel|jewell|smash/i },
    { id: "activities", label: "Activities", match: /activity|activities|race|stunt|challenge|sport\b|golf|fishing|hunting|diving|basketball|time trial|under the bridge|knife flight|jump|parachut/i },
  ];
  const DEFAULT_KIND_COLOR = "#ff65b8";

  const state = {
    map: null,
    categories: [],
    categoriesByKind: new Map(),
    records: [],
    markersByKind: new Map(),
    markersByRecord: new Map(),
    activeKinds: new Set(),
    selectedSubcategories: new Map(),
    expandedKinds: new Set(),
    installPrompt: null,
    initialBounds: [[-1024, 0], [0, 1024]],
  };

  const $ = (id) => document.getElementById(id);
  const safeStorage = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* Private browsing can disable storage. */ } },
  };

  const completedRecords = new Set((() => { try { const value = JSON.parse(safeStorage.get(COMPLETED_KEY) || "[]"); return Array.isArray(value) ? value : []; } catch { return []; } })());
  const journeyCompletedRecords = new Set((() => { try { const value = JSON.parse(safeStorage.get(JOURNEY_COMPLETED_KEY) || "[]"); return Array.isArray(value) ? value : []; } catch { return []; } })());

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  function toArray(data) {
    if (Array.isArray(data)) return data;
    if (data && typeof data === "object") return Object.entries(data).map(([key, value]) => ({ ...(value || {}), kind: value?.kind || value?.id || key }));
    return [];
  }

  function cleanKind(value) {
    return String(value ?? "other").trim() || "other";
  }

  function normalizeCategory(raw) {
    const kind = cleanKind(raw.kind ?? raw.id ?? raw.key);
    return {
      kind,
      name: String(raw.name ?? raw.label ?? raw.title ?? kind.replace(/[-_]+/g, " ")),
      color: visualCategoryColor(raw),
      icon: String(raw.icon ?? raw.emoji ?? "•"),
      group: String(raw.group ?? raw.section ?? "Other"),
    };
  }

  function visualCategoryColor(raw) {
    const text = `${raw.kind ?? ""} ${raw.name ?? raw.label ?? ""} ${raw.group ?? raw.section ?? ""}`.toLowerCase();
    if (/collectible|card|stash|cache|relic|hidden package|bobblehead|action figure|poster/.test(text)) return "#35ddd5";
    if (/mission|activity|race|challenge|sport|crime|gang|bank|robbery|smash|jewel/.test(text)) return "#ff9b55";
    if (/place|store|shop|restaurant|service|landmark/.test(text)) return "#ff65b8";
    return "#b88cff";
  }

  function safeColor(value) {
    const color = String(value ?? "");
    return /^#[0-9a-f]{3,8}$/i.test(color) ? color : DEFAULT_KIND_COLOR;
  }

  function normalizeRecord(raw, index) {
    const x = Number(raw.x);
    const y = Number(raw.y);
    const kind = cleanKind(raw.kind ?? raw.category ?? raw.typeKey);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1024 || y < 0 || y > 1024) return null;
    return {
      ...raw,
      _key: String(raw.id ?? `${kind}-${index}`),
      kind,
      name: String(raw.name ?? raw.title ?? "Unnamed place"),
      type: String(raw.type ?? raw.subtype ?? "").trim(),
      description: String(raw.description ?? raw.location_hint ?? raw.hint ?? "").trim(),
      x,
      y,
      area: String(raw.district ?? raw.area ?? raw.region ?? "Leonida"),
      layerKinds: [kind],
    };
  }

  function categoryLabel(kind) {
    return state.categoriesByKind.get(kind)?.name ?? kind.replace(/[-_]+/g, " ");
  }

  function subcategoryLabel(record, kind = record.kind) {
    if (kind === "gang") {
      const gangFromDescription = record.description.match(/\bGang\s*:\s*([^.;\n]+)/i);
      if (gangFromDescription) return gangFromDescription[1].trim();
      const gangFromName = record.name.match(/^(.+?):\s+/);
      if (gangFromName && !/^robbery opportunity$/i.test(gangFromName[1].trim())) return gangFromName[1].trim();
      return "Not specified";
    }
    const fromName = record.name.match(/^(.+?)\s+card\s*:/i);
    if (fromName) return kind === "card" ? normalizeCardSeriesLabel(fromName[1]) : fromName[1].trim();
    if (kind === "card") return normalizeCardSeriesLabel(record.type.replace(/\s+card$/i, "").trim());
    return record.type.trim();
  }

  function normalizeCardSeriesLabel(label) {
    const key = label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/^the\s+/, "");
    const aliases = {
      "americas next top hooker": "America's Next Top Hooker",
      "legends of ratface": "The Legends of Ratface",
      "vice city club de futbol": "Vice City Club de Fútbol",
    };
    return aliases[key] || label.trim();
  }

  function recordCategoryLabel(record) {
    return record.layerKinds?.includes("jewelers") ? "Jewelry stores" : categoryLabel(record.kind);
  }

  function featureKinds(feature) {
    return state.categories.filter((category) => feature.match.test(`${category.name} ${category.group} ${category.kind}`)).map((category) => category.kind);
  }

  function readFilterSettings() {
    try {
      const saved = JSON.parse(safeStorage.get(FILTERS_KEY) || "null");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        const activeKinds = new Set((saved.activeKinds || []).filter((kind) => state.categoriesByKind.has(kind)));
        const selectedSubcategories = new Map();
        Object.entries(saved.subcategories || {}).forEach(([kind, labels]) => {
          const category = state.categoriesByKind.get(kind);
          if (!category?.subcategories || !Array.isArray(labels)) return;
          const allowed = new Set(category.subcategories.map((item) => item.label));
          selectedSubcategories.set(kind, new Set(labels.filter((label) => allowed.has(label))));
        });
        return { activeKinds, selectedSubcategories };
      }
    } catch { /* Use the starter layers when saved settings are unavailable. */ }
    return { activeKinds: new Set(), selectedSubcategories: new Map() };
  }

  function saveFilterSettings() {
    const subcategories = Object.fromEntries([...state.selectedSubcategories].map(([kind, labels]) => [kind, [...labels]]));
    safeStorage.set(FILTERS_KEY, JSON.stringify({ activeKinds: [...state.activeKinds], subcategories }));
  }

  function isLayerVisible(record, kind) {
    if (!state.activeKinds.has(kind)) return false;
    const selected = state.selectedSubcategories.get(kind);
    return !selected || selected.has(subcategoryLabel(record, kind));
  }

  function isRecordVisible(record) {
    return record.layerKinds.some((kind) => isLayerVisible(record, kind));
  }

  function toggleSubcategory(category, label) {
    const allLabels = new Set(category.subcategories.map((item) => item.label));
    const selected = new Set(state.selectedSubcategories.get(category.kind) || allLabels);
    if (selected.has(label)) selected.delete(label);
    else selected.add(label);
    if (selected.size === allLabels.size) state.selectedSubcategories.delete(category.kind);
    else state.selectedSubcategories.set(category.kind, selected);
    if (selected.has(label)) state.activeKinds.add(category.kind);
    updateVisibleLayers();
  }

  function fitMapToIsland(animate = false) {
    // Keep the full island centered, but start closer so the surrounding empty
    // map area is cropped away on both desktop and mobile.
    state.map.fitBounds(state.initialBounds, { padding: [18, 18], animate });
    state.map.setZoom(Math.min(8, state.map.getZoom() + 2.25), { animate });
  }

  function initMap() {
    if (!window.L) throw new Error("The map library did not load. Check your internet connection and refresh.");
    state.map = L.map("map", {
      crs: L.CRS.Simple,
      minZoom: -2,
      maxZoom: 8,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
      tap: true,
      inertia: true,
    });

    L.tileLayer(TILE_URL, {
      tileSize: 256,
      minNativeZoom: 0,
      maxNativeZoom: 5,
      minZoom: -2,
      noWrap: true,
      // Let Safari display remote raster tiles without requiring CORS access.
    }).addTo(state.map);

    fitMapToIsland();
    state.map.on("click", () => closePlaceCard());
  }

  function markerHtml(record) {
    const category = state.categoriesByKind.get(record.layerKinds.includes("jewelers") ? "jewelers" : record.kind);
    return `<span class="popup-name">${escapeHtml(record.name)}</span><span class="popup-category">${escapeHtml(category?.icon || "•")} ${escapeHtml(recordCategoryLabel(record))}</span>`;
  }

  function isCollectibleRecord(record) {
    const categoryText=record.layerKinds.map(kind=>{const category=state.categoriesByKind.get(kind);return `${kind} ${category?.name||""} ${category?.group||""}`;}).join(" ");
    return /collectible|card|stash|cache|hidden package|action figure|bobblehead|jack.?olantern|wanted poster|voodoo relic/i.test(`${categoryText} ${record.name} ${record.type}`);
  }
  function isActivityRecord(record) {
    const categoryText = record.layerKinds.map((kind) => {
      const category = state.categoriesByKind.get(kind);
      return `${kind} ${category?.name || ""} ${category?.group || ""}`;
    }).join(" ");
    return /activity|activities|race|stunt|challenge|sport|golf|fishing|hunting|diving|basketball|time trial|under the bridge|knife flight|parachut|arcade|shooting range|meditation|drone/i.test(`${categoryText} ${record.name} ${record.type}`);
  }

  function updateJourneyDashboard() {
    const collectibles = state.records.filter(isCollectibleRecord);
    const activities = state.records.filter((record) => !isCollectibleRecord(record) && isActivityRecord(record));
    const discoveries = state.records.filter((record) => !isCollectibleRecord(record) && !isActivityRecord(record));
    const stats = [
      { id: "Collectibles", total: collectibles.length, done: collectibles.filter((record) => completedRecords.has(record._key)).length },
      { id: "Achievements", total: GTA6_ACHIEVEMENTS.length, done: GTA6_ACHIEVEMENTS.filter((item) => earnedGta6Achievements.has(item[0])).length },
      { id: "Activities", total: activities.length, done: activities.filter((record) => journeyCompletedRecords.has(record._key)).length },
      { id: "Discoveries", total: discoveries.length, done: discoveries.filter((record) => journeyCompletedRecords.has(record._key)).length },
    ];
    const total = stats.reduce((sum, item) => sum + item.total, 0);
    const done = stats.reduce((sum, item) => sum + item.done, 0);
    const percent = total ? Math.round(done / total * 100) : 0;
    $("journeyPercent").textContent = `${percent}%`;
    $("journeySummary").textContent = `${done.toLocaleString()} of ${total.toLocaleString()} tracked objectives complete`;
    $("journeyFill").style.width = `${percent}%`;
    $("journeyBar").setAttribute("aria-valuenow", String(percent));
    stats.forEach((item) => {
      const value = $(`journey${item.id}`);
      const fill = $(`journey${item.id}Fill`);
      if (value) value.textContent = `${item.done.toLocaleString()} / ${item.total.toLocaleString()}`;
      if (fill) fill.style.width = `${item.total ? Math.round(item.done / item.total * 100) : 0}%`;
    });
  }

  function updateProgress() {
    const items = state.records.filter(isCollectibleRecord);
    const done = items.filter((record) => completedRecords.has(record._key)).length;
    const percent = items.length ? Math.round(done / items.length * 100) : 0;
    $("progressPercent").textContent = `${percent}%`;
    $("progressSummary").textContent = items.length ? `${done.toLocaleString()} of ${items.length.toLocaleString()} collectibles completed` : "No collectible categories found in the current map data.";
    $("progressFill").style.width = `${percent}%`;
    $("progressBar").setAttribute("aria-valuenow", String(percent));
    const counts = new Map();
    items.forEach((record) => {
      const label = recordCategoryLabel(record);
      if (!counts.has(label)) counts.set(label, { total: 0, done: 0 });
      const item = counts.get(label);
      item.total++;
      if (completedRecords.has(record._key)) item.done++;
    });
    $("progressBreakdown").replaceChildren();
    [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).forEach(([label, item]) => {
      const chip = document.createElement("span");
      chip.className = "progress-chip";
      chip.textContent = `${label}: ${item.done}/${item.total}`;
      $("progressBreakdown").append(chip);
    });
    renderAchievements();
    updateJourneyDashboard();
    const button = $("collectToggle");
    if (button && state.selectedRecord) {
      const collectible = isCollectibleRecord(state.selectedRecord);
      const marked = collectible ? completedRecords.has(state.selectedRecord._key) : journeyCompletedRecords.has(state.selectedRecord._key);
      button.textContent = collectible ? (marked ? "✓ Collected" : "＋ Mark as collected")
        : isActivityRecord(state.selectedRecord) ? (marked ? "✓ Activity complete" : "＋ Mark activity complete")
          : (marked ? "✓ Discovered" : "＋ Mark discovered");
      button.setAttribute("aria-pressed", String(marked));
      button.hidden = false;
    }
  }
  const GTA6_ACHIEVEMENTS = [
    ["vice-price","Vice Got a Price!","Earn the full award set and become a Leonida Legend.",0,"Platinum",false],
    ["long-road","A Long Road","Reach 100% game completion.",100,"Gold",false],
    ["stunts","Cunning Stunts","Complete 250 stunts.",40,"Silver",false],
    ["master-none","Master of None","Try all 9 activity types at least once.",20,"Bronze",false],
    ["shootist","The Shootist","Earn gold in all 42 Shooting Range challenges.",40,"Silver",false],
    ["top-fun","Top Fun","Win a drone race at all 14 locations.",15,"Bronze",false],
    ["cash-kudos","Earn Cash, Not Kudos","Win 20 different races.",20,"Bronze",false],
    ["baited","Baited My Tackle","Beat Cal in a fishing challenge.",10,"Bronze",false],
    ["stick-fiddler","Stick Fiddler","Finish an arcade game.",10,"Bronze",false],
    ["strangers","Strangers & Freaks","Complete 8 stranger mission strands across Leonida.",30,"Silver",false],
    ["positive-mind","Positive Mental Attitude","Meditate at all 18 meditation spots.",10,"Bronze",false],
    ["deck","Don't Touch My Deck","Complete 3 collectible card sets.",30,"Silver",false],
    ["wainkan","You WAiNKer!","Use WAiNK at 100 different locations.",30,"Silver",false],
    ["one-last","One Last Thing","Complete 50 challenges.",5,"Bronze",false],
    ["hot-together","Hot Together","Escape a 4-star Wanted Level with your partner.",20,"Bronze",false],
    ["retail","Retail Therapy","Rob 3 shops in a row with your partner without losing your Wanted Level.",20,"Bronze",false],
    ["whip","Whip It Good","Discover 100 vehicles.",20,"Bronze",false],
    ["gunslinger","Gunslinger","Take down 5 enemies with one use of Combat Focus.",10,"Bronze",false],
    ["sneakthief","Sneakthief","Rob a jewelry store without being detected.",10,"Bronze",false],
    ["withdrawal","Maximum Withdrawal","Rob 5 bank vaults and escape.",40,"Silver",false],
    ["blitz","A Classic Blitz Play","Rob an armored truck and get away.",10,"Bronze",false],
    ["goodtime","The Goodtime State","Explore all of Leonida.",20,"Bronze",false],
    ["pest-control","Pest Control","Rob an illegal operation for each of the 9 gangs.",20,"Bronze",false],
    ["dime","Dime on the Dollar","Launder $250,000 in marked bills through your contacts.",20,"Bronze",false],
    ["treat","Treat Yo Self","Spend $100,000 across shops.",15,"Bronze",false],
    ["little-boxes","Little Boxes","Purchase all 8 garage properties.",15,"Bronze",false],
    ["on-spot","On the Spot","Register 10 vehicles in the Scooter Bros app.",15,"Bronze",false],
    ["just-paradise","Just Like Paradise","Complete Gone Fishing.",5,"Bronze",true],
    ["paradise-lost","Paradise Lost","Complete Chapter 1.",20,"Bronze",true],
    ["drug-money","T**s Ass Drug Money","Complete Chapter 2.",20,"Bronze",true],
    ["vice-baby","Vice City, Baby!","Complete Chapter 3.",20,"Bronze",true],
    ["world-ma","Top Of The World, Ma","Complete Chapter 4.",20,"Bronze",true],
    ["know-off","You Gotta Know When to Get Off","Complete the final story mission.",50,"Gold",true],
    ["trust","Trust","Complete Breakfast Run.",10,"Bronze",true],
    ["break-bank","Break the Bank","Complete The Cartel Heist.",25,"Bronze",true],
    ["family","Family Matters","Complete Child's Play.",15,"Bronze",true],
    ["dwnfall","DWNFALL","Complete Headliners.",15,"Bronze",true],
    ["hijacked","Hi-Jacked","Complete VCIA Takedown.",25,"Bronze",true],
    ["snow","Snow Storm","Complete Operation Savage Glory.",25,"Bronze",true],
    ["rehab","Road to Rehabilitation","Finish Andy's mission strand.",15,"Bronze",true],
    ["boat","This Was No Boat Accident","Finish Kenton's mission strand.",15,"Bronze",true],
    ["lone-rider","The Lone Rider","Finish Billy's mission strand.",15,"Bronze",true],
    ["supply","Supply & Demand","Finish Randy's mission strand.",20,"Bronze",true],
    ["spin","Spin On This!","Finish Tyrone's mission strand.",15,"Bronze",true],
    ["fair-game","Fair Game","Find and hunt one of the unique animals Bret wants.",15,"Bronze",true],
    ["catch-me","Catch Me If You Can","Make an unscheduled departure from VCIA.",10,"Bronze",true],
    ["tank","Challenging Tank","The listing uses a Rhino tank joke; the exact task is unclear.",10,"Bronze",true],
    ["beginning","In The Beginning...","Enjoy a cocktail with a view over Ocean Beach.",5,"Bronze",true],
    ["capital","Capital Offense","Smash your way out of a vehicle showroom.",5,"Bronze",true],
    ["bowling","Let's Go Bowling","Bowl at Kolt & Associates' bowling alley.",5,"Bronze",true],
    ["personal-best","Personal Best","The listing hints at a partnership with mass appeal; exact task is unclear.",5,"Bronze",true],
    ["actions","Actions Speak Louder","The listing hints at choices made for better or worse.",5,"Bronze",true],
    ["bad-luck","Bad Luck, I Guess","The listing hints that a second attempt is the charm.",5,"Bronze",true],
    ["truth","The Truth Is Out There","The listing gives a cryptic hint; exact task is unclear.",5,"Bronze",true],
    ["ten-pin","Ten Pin","Knock people over with a melee attack while riding past.",5,"Bronze",true]
  ];
  const GTA6_ACHIEVEMENTS_KEY = "leonida-gta6-achievements-v1";
  const earnedGta6Achievements = new Set((() => { try { return JSON.parse(safeStorage.get(GTA6_ACHIEVEMENTS_KEY) || "[]"); } catch { return []; } })());

  function renderAchievements() {
    const root = $("achievementGrid");
    if (!root) return;
    root.replaceChildren();
    const earned = earnedGta6Achievements.size;
    $("achievementCount").textContent = `${earned} / ${GTA6_ACHIEVEMENTS.length} unlocked`;
    const earnedPoints = GTA6_ACHIEVEMENTS.filter(item => earnedGta6Achievements.has(item[0])).reduce((sum,item)=>sum+item[3],0);
    const summary = $("achievementSummary");
    if (summary) summary.textContent = `${earnedPoints} / 1,000 Gamerscore · Xbox list`;
    GTA6_ACHIEVEMENTS.forEach((item,index) => {
      const [id,name,detail,points,grade,spoiler] = item;
      const isEarned = earnedGta6Achievements.has(id);
      const card = document.createElement("article");
      card.className = `achievement-card gta-achievement${isEarned ? " unlocked" : ""}`;
      const top = document.createElement("div"); top.className = "achievement-card-top";
      const icon = document.createElement("span"); icon.className = "achievement-icon";
      icon.textContent = grade === "Platinum" ? "🏆" : grade === "Gold" ? "🥇" : grade === "Silver" ? "🥈" : "🏅";
      const title = document.createElement("strong"); title.textContent = name;
      const pointsLabel = document.createElement("span"); pointsLabel.className = "achievement-points"; pointsLabel.textContent = `${points}G`;
      top.append(icon,title,pointsLabel);
      const description = document.createElement("span"); description.className = "achievement-detail";
      description.textContent = detail;
      const bottom = document.createElement("div"); bottom.className = "achievement-card-bottom";
      const status = document.createElement("small"); status.textContent = isEarned ? "UNLOCKED" : grade.toUpperCase();
      const toggle = document.createElement("button"); toggle.type = "button"; toggle.className = "achievement-check";
      toggle.setAttribute("aria-pressed",String(isEarned)); toggle.textContent = isEarned ? "✓ Earned" : "＋ Mark earned";
      toggle.addEventListener("click",()=>{
        if(earnedGta6Achievements.has(id)) earnedGta6Achievements.delete(id); else earnedGta6Achievements.add(id);
        safeStorage.set(GTA6_ACHIEVEMENTS_KEY,JSON.stringify([...earnedGta6Achievements]));
        updateProgress();
      });
      bottom.append(status,toggle); card.append(top,description,bottom); root.append(card);
    });
  }

  function toggleCollected(record) {
    const collectible = isCollectibleRecord(record);
    const progressSet = collectible ? completedRecords : journeyCompletedRecords;
    if (progressSet.has(record._key)) progressSet.delete(record._key);
    else progressSet.add(record._key);
    safeStorage.set(collectible ? COMPLETED_KEY : JOURNEY_COMPLETED_KEY, JSON.stringify([...progressSet]));
    updateProgress();
  }

  function buildMarkers() {
    const canvas = L.canvas({ padding: 0.5 });
    state.records.forEach((record) => {
      const category = state.categoriesByKind.get(record.layerKinds.includes("jewelers") ? "jewelers" : record.kind);
      const color = category?.color || DEFAULT_KIND_COLOR;
      const markerIcon=L.divIcon({className:"map-pin-wrap",html:`<span class="map-pin" style="--pin-color:${escapeHtml(color)}"><span>${escapeHtml(category?.icon||"•")}</span></span>`,iconSize:[29,36],iconAnchor:[14,33],popupAnchor:[0,-31]});
      const marker=L.marker([-record.y,record.x],{icon:markerIcon,riseOnHover:true});
      marker.options.layerKinds = record.layerKinds;
      marker.options.record = record;
      marker.bindPopup(markerHtml(record), { closeButton: false, offset: [0, -2], autoPanPadding: [24, 60] });
      marker.on("click", () => showPlaceCard(record));
      record.layerKinds.forEach((kind) => {
        if (!state.markersByKind.has(kind)) state.markersByKind.set(kind, []);
        state.markersByKind.get(kind).push(marker);
      });
      state.markersByRecord.set(record._key, marker);
    });
    updateVisibleLayers();
  }

  function updateVisibleLayers() {
    if (!state.map) return;
    const allMarkers = new Set([...state.markersByKind.values()].flat());
    allMarkers.forEach((marker) => {
      const shouldShow = marker.options.layerKinds.some((kind) => isLayerVisible(marker.options.record, kind));
      if (shouldShow && !state.map.hasLayer(marker)) marker.addTo(state.map);
      if (!shouldShow && state.map.hasLayer(marker)) state.map.removeLayer(marker);
    });
    saveFilterSettings();
    renderQuickFilters();
    renderCategoryList();
    updateCounts();
  }

  function updateCounts() {
    const active = state.activeKinds.size;
    const total = state.categories.length;
    const visible = state.records.reduce((count, record) => count + (isRecordVisible(record) ? 1 : 0), 0);
    $("activeLayerCount").textContent = `${active}/${total}`;
    $("mapBadgeText").textContent = `${visible.toLocaleString()} LOCATIONS SHOWING`;
    $("statusLine").textContent = `${visible.toLocaleString()} of ${state.records.length.toLocaleString()} locations · ${active} ${active === 1 ? "layer" : "layers"} on`;
    $("sheetCount").textContent = `${active} of ${total} layers on`;
    $("toggleAll").textContent = active === total ? "Hide all" : "Show all";
  }

  function renderQuickFilters() {
    const root = $("quickFilters");
    root.replaceChildren();
    QUICK_GROUPS.forEach((feature) => {
      const kinds = featureKinds(feature);
      if (!kinds.length) return;
      const enabledCount = kinds.filter((kind) => state.activeKinds.has(kind)).length;
      const isActive = enabledCount === kinds.length;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "quick-chip";
      button.setAttribute("aria-pressed", String(isActive));
      button.innerHTML = `<span class="chip-dot" aria-hidden="true"></span>${escapeHtml(feature.label)}`;
      button.addEventListener("click", () => {
        const next = !isActive;
        kinds.forEach((kind) => next ? state.activeKinds.add(kind) : state.activeKinds.delete(kind));
        updateVisibleLayers();
      });
      root.append(button);
    });
  }

  function renderCategoryList() {
    const root = $("categoryList");
    if (!state.categories.length) return;
    const groups = new Map();
    state.categories.forEach((category) => {
      if (!groups.has(category.group)) groups.set(category.group, []);
      groups.get(category.group).push(category);
    });
    root.replaceChildren();
    const groupOrder = ["Crime", "Places", "Activities", "Collectibles", "Other"];
    const layerOrder = { gang: 0, bank: 1, jewelers: 2, smash: 3, card: 4 };
    [...groups.entries()].sort(([a], [b]) => {
      const aRank = groupOrder.indexOf(a) < 0 ? groupOrder.length : groupOrder.indexOf(a);
      const bRank = groupOrder.indexOf(b) < 0 ? groupOrder.length : groupOrder.indexOf(b);
      return aRank - bRank || a.localeCompare(b);
    }).forEach(([group, categories]) => {
      const section = document.createElement("section");
      section.className = "category-group";
      const heading = document.createElement("h3");
      heading.className = "category-group-title";
      heading.textContent = group;
      section.append(heading);

      categories.sort((a, b) => (layerOrder[a.kind] ?? 99) - (layerOrder[b.kind] ?? 99) || a.name.localeCompare(b.name)).forEach((category) => {
        const row = document.createElement("div");
        row.className = "category-row";
        const icon = document.createElement("span");
        icon.className = "category-icon";
        icon.style.color = category.color;
        icon.textContent = category.icon || "•";
        icon.setAttribute("aria-hidden", "true");
        const copy = document.createElement("span");
        copy.className = "category-copy";
        const nameLine = document.createElement("span");
        nameLine.className = "category-name-line";
        const name = document.createElement("span");
        name.className = "category-name";
        name.textContent = category.name;
        nameLine.append(name);
        if (category.subcategories?.length > 1) {
          const expanded = state.expandedKinds.has(category.kind);
          const childLabel = category.kind === "card" ? "card series" : category.kind === "gang" ? "gangs" : "subcategories";
          const countLabel = category.kind === "card" ? "series" : category.kind === "gang" ? "gangs" : "types";
          const expand = document.createElement("button");
          expand.type = "button";
          expand.className = "subcategory-expand";
          expand.setAttribute("aria-expanded", String(expanded));
          expand.setAttribute("aria-label", `${expanded ? "Hide" : "Show"} ${childLabel} for ${category.name}`);
          expand.innerHTML = `<span>${category.subcategories.length} ${countLabel}</span><span class="chevron" aria-hidden="true">⌄</span>`;
          expand.addEventListener("click", () => {
            if (state.expandedKinds.has(category.kind)) state.expandedKinds.delete(category.kind);
            else state.expandedKinds.add(category.kind);
            renderCategoryList();
          });
          nameLine.append(expand);
        }
        const meta = document.createElement("span");
        meta.className = "category-meta";
        meta.textContent = `${(category.count || 0).toLocaleString()} mapped`;
        copy.append(nameLine, meta);
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "switch";
        toggle.setAttribute("role", "switch");
        toggle.setAttribute("aria-label", `Show ${category.name}`);
        toggle.setAttribute("aria-checked", String(state.activeKinds.has(category.kind)));
        toggle.addEventListener("click", () => {
          if (state.activeKinds.has(category.kind)) state.activeKinds.delete(category.kind);
          else state.activeKinds.add(category.kind);
          updateVisibleLayers();
        });
        row.append(icon, copy, toggle);
        section.append(row);

        if (category.subcategories?.length > 1) {
          const subcategoryList = document.createElement("div");
          subcategoryList.className = "subcategory-list";
          subcategoryList.hidden = !state.expandedKinds.has(category.kind);
          category.subcategories.forEach((subcategory) => {
            const subcategoryRow = document.createElement("div");
            subcategoryRow.className = "subcategory-row";
            const subcategoryCopy = document.createElement("span");
            subcategoryCopy.className = "subcategory-copy";
            const subcategoryName = document.createElement("span");
            subcategoryName.className = "subcategory-name";
            subcategoryName.textContent = subcategory.label;
            const subcategoryCount = document.createElement("span");
            subcategoryCount.className = "subcategory-count";
            const itemLabel = category.kind === "card"
              ? (subcategory.count === 1 ? "card" : "cards")
              : category.kind === "gang"
                ? (subcategory.count === 1 ? "operation" : "operations")
                : (subcategory.count === 1 ? "location" : "locations");
            subcategoryCount.textContent = `${subcategory.count.toLocaleString()} ${itemLabel}`;
            subcategoryCopy.append(subcategoryName, subcategoryCount);
            const subcategoryToggle = document.createElement("button");
            subcategoryToggle.type = "button";
            subcategoryToggle.className = "switch subcategory-switch";
            subcategoryToggle.setAttribute("role", "switch");
            const toggleLabel = category.kind === "card" ? "series" : category.kind === "gang" ? "locations" : "type";
            subcategoryToggle.setAttribute("aria-label", `Show ${subcategory.label} ${toggleLabel}`);
            const selected = state.selectedSubcategories.get(category.kind);
            subcategoryToggle.setAttribute("aria-checked", String(!selected || selected.has(subcategory.label)));
            subcategoryToggle.addEventListener("click", () => toggleSubcategory(category, subcategory.label));
            subcategoryRow.append(subcategoryCopy, subcategoryToggle);
            subcategoryList.append(subcategoryRow);
          });
          section.append(subcategoryList);
        }
      });
      root.append(section);
    });
  }

  function showPlaceCard(record) {
    state.selectedRecord=record;
    $("placeCategory").textContent = recordCategoryLabel(record);
    $("placeName").textContent = record.name;
    $("placeArea").textContent = record.area || "Leonida";
    const description = $("placeDescription");
    const extraDescription = record.description || (record.kind === "card"
      ? `The pin marks this card's listed location${record.area ? ` in ${record.area}` : ""}. No more specific community tip is available yet.`
      : "");
    description.textContent = extraDescription;
    description.hidden = !extraDescription;
    $("placeCard").hidden = false;
    updateProgress();
  }

  function closePlaceCard() {
    $("placeCard").hidden = true;
  }

  function showSearchResults(query) {
    const root = $("searchResults");
    const normalized = query.trim().toLocaleLowerCase();
    $("clearSearch").hidden = !query;
    if (normalized.length < 2) {
      root.hidden = true;
      root.replaceChildren();
      return;
    }

    const found = state.records.filter((record) => `${record.name} ${record.area} ${record.layerKinds.map(categoryLabel).join(" ")}`.toLocaleLowerCase().includes(normalized)).slice(0, 8);
    root.replaceChildren();
    root.hidden = false;
    if (!found.length) {
      const message = document.createElement("div");
      message.className = "no-results";
      message.textContent = "No matching places in the current community data.";
      root.append(message);
      return;
    }

    found.forEach((record) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "result-button";
      const dot = document.createElement("span");
      dot.className = "result-dot";
      dot.style.backgroundColor = state.categoriesByKind.get(record.layerKinds.includes("jewelers") ? "jewelers" : record.kind)?.color || DEFAULT_KIND_COLOR;
      const copy = document.createElement("span");
      copy.className = "result-copy";
      const name = document.createElement("span");
      name.className = "result-name";
      name.textContent = record.name;
      const meta = document.createElement("span");
      meta.className = "result-meta";
      meta.textContent = `${recordCategoryLabel(record)} · ${record.area}`;
      copy.append(name, meta);
      button.append(dot, copy);
      button.addEventListener("click", () => selectRecord(record));
      root.append(button);
    });
  }

  function selectRecord(record) {
    state.activeKinds.add(record.kind);
    updateVisibleLayers();
    const marker = state.markersByRecord.get(record._key);
    if (marker) {
      state.map.flyTo(marker.getLatLng(), Math.max(state.map.getZoom(), 2.5), { duration: 0.55 });
      window.setTimeout(() => marker.openPopup(), 580);
    }
    showPlaceCard(record);
    $("searchResults").hidden = true;
    $("locationSearch").blur();
  }

  function openFilterSheet() {
    $("sheetBackdrop").hidden = false;
    $("filterSheet").classList.add("open");
    $("filterSheet").setAttribute("aria-hidden", "false");
    document.body.classList.add("sheet-open");
  }

  function closeFilterSheet() {
    $("filterSheet").classList.remove("open");
    $("filterSheet").setAttribute("aria-hidden", "true");
    document.body.classList.remove("sheet-open");
    window.setTimeout(() => { $("sheetBackdrop").hidden = true; }, 250);
  }


  const PLATFORM_API_BASE = "/api/platform";
  let platformCsrfToken = "";

  function setPlatformMessage(message, tone = "") {
    const node = $("platformSyncMessage");
    if (!node) return;
    node.textContent = message;
    node.dataset.tone = tone;
  }

  function currentProgressBackup() {
    return {
      format: "leonida-progress-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      collectibles: [...completedRecords],
      activitiesAndDiscoveries: [...journeyCompletedRecords],
      achievements: [...earnedGta6Achievements],
    };
  }

  function exportProgressBackup() {
    const blob = new Blob([JSON.stringify(currentProgressBackup(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "leonida-progress-backup.json";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setPlatformMessage("Progress backup exported. Keep the JSON file somewhere safe.");
  }

  async function importProgressBackup(file) {
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      if (backup?.format !== "leonida-progress-backup" || backup.version !== 1 ||
          !Array.isArray(backup.collectibles) || !Array.isArray(backup.activitiesAndDiscoveries) ||
          !Array.isArray(backup.achievements)) {
        throw new Error("That file is not a supported Leonida progress backup.");
      }
      if (!window.confirm("Replace the progress saved on this device with the backup?")) return;
      completedRecords.clear();
      journeyCompletedRecords.clear();
      earnedGta6Achievements.clear();
      backup.collectibles.forEach((id) => completedRecords.add(String(id)));
      backup.activitiesAndDiscoveries.forEach((id) => journeyCompletedRecords.add(String(id)));
      backup.achievements.forEach((id) => earnedGta6Achievements.add(String(id)));
      safeStorage.set(COMPLETED_KEY, JSON.stringify([...completedRecords]));
      safeStorage.set(JOURNEY_COMPLETED_KEY, JSON.stringify([...journeyCompletedRecords]));
      safeStorage.set(GTA6_ACHIEVEMENTS_KEY, JSON.stringify([...earnedGta6Achievements]));
      updateProgress();
      setPlatformMessage("Backup imported. Your map checklist and achievement progress have been restored.", "success");
    } catch (error) {
      setPlatformMessage(error.message || "Could not read that backup file.", "error");
    }
  }

  async function requestPlatformApi(path, options = {}) {
    const response = await fetch(`${PLATFORM_API_BASE}${path}`, {
      ...options,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(platformCsrfToken && options.method && options.method !== "GET" ? { "X-CSRF-Token": platformCsrfToken } : {}), ...(options.headers || {}) },
    });
    if (!response.ok) {
      if (response.status === 404 || response.status === 405) throw new Error("The secure console account service is not installed on this site yet.");
      throw new Error(`Console sync service returned ${response.status}.`);
    }
    return response.json();
  }

  function applyPlatformStatus(status) {
    const connected = new Set(status?.connectedPlatforms || []);
    $("playstationStatus").textContent = connected.has("playstation") ? "Connected" : "Not connected";
    $("xboxStatus").textContent = connected.has("xbox") ? "Connected" : "Not connected";
    $("playstationStatus").classList.toggle("is-connected", connected.has("playstation"));
    $("xboxStatus").classList.toggle("is-connected", connected.has("xbox"));
    if (status?.authUrls) {
      ["playstation", "xbox"].forEach((platform) => {
        const url = status.authUrls[platform];
        const node = document.querySelector(`[data-connect-platform="${platform}"]`);
        if (node && typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) {
          node.hidden = false;
          node.onclick = () => { location.href = url; };
        }
      });
    }
  }

  async function syncConsoleProgress(automatic = false) {
    const button = $("syncPlatforms");
    if (!automatic) {
      button.disabled = true;
      button.textContent = "Syncing…";
    }
    try {
      const result = await requestPlatformApi("/sync", { method: "POST", body: JSON.stringify({ trigger: automatic ? "app-open" : "manual" }) });
      applyPlatformStatus(result);
      const earnedIds = Array.isArray(result.achievements) ? result.achievements : [];
      earnedIds.forEach((id) => earnedGta6Achievements.add(String(id)));
      if (earnedIds.length) safeStorage.set(GTA6_ACHIEVEMENTS_KEY, JSON.stringify([...earnedGta6Achievements]));
      updateProgress();
      if (result.syncAvailable === false) {
        setPlatformMessage(result.message || "Console account sync is not configured yet. Your local map progress is safe.", "error");
        return;
      }
      const minutes = Number(result.playtimeMinutes);
      const playtime = Number.isFinite(minutes) && minutes >= 0 ? ` · ${Math.floor(minutes / 60)}h ${minutes % 60}m playtime reported` : "";
      setPlatformMessage(`Console progress synced successfully${playtime}.`, "success");
    } catch (error) {
      if (!automatic) setPlatformMessage(error.message || "Console sync could not be completed.", "error");
      else setPlatformMessage("Automatic sync is waiting for the secure PlayStation / Xbox account service to be configured.");
    } finally {
      if (!automatic) {
        button.disabled = false;
        button.textContent = "↻ Sync console progress";
      }
    }
  }

  async function checkConsoleConnectionsOnOpen() {
    try {
      const status = await requestPlatformApi("/status", { method: "GET", headers: {} });
      platformCsrfToken = typeof status.csrfToken === "string" ? status.csrfToken : "";
      applyPlatformStatus(status);
      if ((status.connectedPlatforms || []).length) await syncConsoleProgress(true);
      else setPlatformMessage("No console accounts connected yet. Your existing local progress is safe.");
    } catch {
      setPlatformMessage("Secure account linking is not configured on this static site yet. No console password or token is requested here.");
    }
  }

  function attachPlatformControls() {
    $("syncPlatforms")?.addEventListener("click", () => syncConsoleProgress(false));
    $("exportProgress")?.addEventListener("click", exportProgressBackup);
    $("importProgress")?.addEventListener("click", () => $("progressBackupFile").click());
    $("progressBackupFile")?.addEventListener("change", (event) => {
      importProgressBackup(event.target.files?.[0]);
      event.target.value = "";
    });
    checkConsoleConnectionsOnOpen();
  }

  function attachControls() {
    $("zoomIn").addEventListener("click", () => state.map.zoomIn());
    $("zoomOut").addEventListener("click", () => state.map.zoomOut());
    $("resetMap").addEventListener("click", () => fitMapToIsland(true));
    $("closePlace").addEventListener("click", closePlaceCard);
    $("collectToggle").addEventListener("click",()=>{if(state.selectedRecord)toggleCollected(state.selectedRecord);});
    $("resetProgress").addEventListener("click", () => {
      if ((!completedRecords.size && !journeyCompletedRecords.size && !earnedGta6Achievements.size) ||
          !window.confirm("Reset all personal journey progress on this device, including collectibles and achievements?")) return;
      completedRecords.clear();
      journeyCompletedRecords.clear();
      earnedGta6Achievements.clear();
      safeStorage.set(COMPLETED_KEY, "[]");
      safeStorage.set(JOURNEY_COMPLETED_KEY, "[]");
      safeStorage.set(GTA6_ACHIEVEMENTS_KEY, "[]");
      updateProgress();
    });
    $("openFilters").addEventListener("click", openFilterSheet);
    $("closeFilters").addEventListener("click", closeFilterSheet);
    $("sheetBackdrop").addEventListener("click", closeFilterSheet);
    $("toggleAll").addEventListener("click", () => {
      if (state.activeKinds.size === state.categories.length) state.activeKinds.clear();
      else {
        state.categories.forEach((category) => state.activeKinds.add(category.kind));
        state.selectedSubcategories.clear();
      }
      updateVisibleLayers();
    });
    $("locationSearch").addEventListener("input", (event) => showSearchResults(event.target.value));
    $("locationSearch").addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.currentTarget.value = "";
        showSearchResults("");
        event.currentTarget.blur();
      }
      if (event.key === "Enter") {
        const firstResult = $("searchResults").querySelector(".result-button");
        if (firstResult) firstResult.click();
      }
    });
    $("clearSearch").addEventListener("click", () => {
      $("locationSearch").value = "";
      showSearchResults("");
      $("locationSearch").focus();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeFilterSheet();
    });
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      state.installPrompt = event;
      $("installButton").hidden = false;
    });
    $("installButton").addEventListener("click", async () => {
      if (!state.installPrompt) {
        alert("On iPhone, open this page in Safari, tap Share, then choose Add to Home Screen.");
        return;
      }
      state.installPrompt.prompt();
      await state.installPrompt.userChoice;
      state.installPrompt = null;
      $("installButton").hidden = true;
    });
  }

  async function fetchJson(path) {
    const response = await fetch(`${DATA_BASE}${path}`, { mode: "cors", cache: "no-cache" });
    if (!response.ok) throw new Error(`Map data request failed (${response.status}).`);
    return response.json();
  }

  async function loadData() {
    const [rawCategories, rawLocations, rawPlaces] = await Promise.all([
      fetchJson("/data/categories.json"),
      fetchJson("/data/locations.json"),
      fetchJson("/data/places.json").catch(() => []),
    ]);

    const categoryRows = toArray(rawCategories.kinds ?? rawCategories).map(normalizeCategory);
    const records = [...toArray(rawLocations), ...toArray(rawPlaces)]
      .map(normalizeRecord)
      .filter(Boolean);

    const seen = new Set();
    state.records = records.filter((record) => {
      const signature = `${record.kind}|${record.name.toLocaleLowerCase()}|${record.x.toFixed(2)}|${record.y.toFixed(2)}`;
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    });

    const counts = new Map();
    state.records.forEach((record) => counts.set(record.kind, (counts.get(record.kind) || 0) + 1));
    const categories = categoryRows.filter((category) => counts.has(category.kind));
    const known = new Set(categories.map((category) => category.kind));
    counts.forEach((count, kind) => {
      if (!known.has(kind)) categories.push(normalizeCategory({ kind, name: kind.replace(/[-_]+/g, " "), group: "Other", count }));
    });
    state.categories = categories.map((category) => ({ ...category, count: counts.get(category.kind) || 0 }));
    const jewelers = state.records.filter((record) => /jewel|jewell/i.test(record.name));
    if (jewelers.length) {
      state.categories.push({ kind: "jewelers", name: "Jewelry stores", color: "#d4a746", icon: "💎", group: "Crime", count: jewelers.length, derived: true });
      jewelers.forEach((record) => { record.layerKinds = [...new Set([...record.layerKinds, "jewelers"])]; });
    }
    const subtypeCounts = new Map();
    state.records.forEach((record) => record.layerKinds.forEach((kind) => {
      const label = subcategoryLabel(record, kind);
      if (!label) return;
      if (!subtypeCounts.has(kind)) subtypeCounts.set(kind, new Map());
      const countsByLabel = subtypeCounts.get(kind);
      countsByLabel.set(label, (countsByLabel.get(label) || 0) + 1);
    }));
    state.categories.forEach((category) => {
      const countsByLabel = subtypeCounts.get(category.kind);
      const maxSubcategories = category.kind === "card" ? 40 : 20;
      if (!countsByLabel || countsByLabel.size < 2 || countsByLabel.size > maxSubcategories) return;
      category.subcategories = [...countsByLabel.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => a.label.localeCompare(b.label));
    });
    state.categoriesByKind = new Map(state.categories.map((category) => [category.kind, category]));
    updateProgress();

    const settings = readFilterSettings();
    state.activeKinds = settings.activeKinds;
    state.selectedSubcategories = settings.selectedSubcategories;
    buildMarkers();
    renderCategoryList();
    updateCounts();
    $("statusLine").textContent = `${state.records.length.toLocaleString()} community locations loaded · Tap a pin for details`;
  }

  async function start() {
    try {
      initMap();
      attachControls();
      attachPlatformControls();
      await loadData();
    } catch (error) {
      console.error(error);
      $("statusLine").textContent = "Could not load map data. Check your connection, then refresh.";
      $("mapBadgeText").textContent = "MAP DATA UNAVAILABLE";
      $("categoryList").innerHTML = `<div class="no-results">${escapeHtml(error.message || "Map data is unavailable.")}</div>`;
    }

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
      navigator.serviceWorker.register("./service-worker.js").catch((error) => console.info("Offline shell not enabled", error));
    }
  }

  document.addEventListener("DOMContentLoaded", start);
})();
