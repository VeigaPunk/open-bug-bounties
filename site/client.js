(() => {
  const PAGE_SIZE = 48;

  const searchInput = document.querySelector("input[type='search']");
  const [platformSelect, surfaceSelect] = document.querySelectorAll(".filter-row select");
  const sortSelect = document.querySelector(".sort-select select");
  const sourceButtons = Array.from(document.querySelectorAll(".segmented button"));
  const statusText = document.querySelector("p[role='status']");
  const table = document.querySelector(".program-table");
  const emptyState = document.querySelector(".empty-state");
  const resetButton = emptyState.querySelector("button");
  const loadMore = document.querySelector(".load-more");
  const loadMoreSpan = loadMore.querySelector("span");
  const attemptElement = document.querySelector("[data-attempt]");
  const attemptTimestamp = Date.parse(attemptElement.dataset.attempt);

  const rows = Array.from(document.querySelectorAll(".program-row")).map((element, order) => {
    const platform = element.dataset.platform;
    const surface = element.querySelector(".surface-cell").textContent;
    const name = element.querySelector(".program-name a").textContent;
    const note = element.querySelector(".program-name small")?.textContent ?? "";
    const reward = element.dataset.reward;
    return {
      element,
      order,
      kind: platform === "Direct" ? "First-party" : "Platform",
      platform,
      surface,
      reward: reward === undefined ? 0 : Number(reward),
      number: element.querySelector(".row-number"),
      searchText: `${name} ${platform} ${surface} ${note}`.toLocaleLowerCase(),
    };
  });

  let limit = PAGE_SIZE;
  let appliedSort = "name";
  let sourceFilter =
    sourceButtons.find((button) => button.getAttribute("aria-pressed") === "true")?.textContent?.trim() ??
    "All";

  function sortRows(mode) {
    return [...rows].sort((a, b) => {
      if (mode === "reward") return b.reward - a.reward || a.order - b.order;
      if (mode === "source") return a.platform.localeCompare(b.platform) || a.order - b.order;
      return a.order - b.order;
    });
  }

  function reorderRows() {
    for (const row of sortRows(sortSelect.value)) {
      table.insertBefore(row.element, emptyState);
    }
    appliedSort = sortSelect.value;
  }

  function applyFilters() {
    const needle = searchInput.value.trim().toLocaleLowerCase();
    const platform = platformSelect.value;
    const surface = surfaceSelect.value;
    const filtered = sortRows(appliedSort).filter(
      (row) =>
        (!needle || row.searchText.includes(needle)) &&
        (sourceFilter === "All" || row.kind === sourceFilter) &&
        (platform === "All" || row.platform === platform) &&
        (surface === "All" || row.surface === surface),
    );
    const positions = new Map(filtered.map((row, index) => [row.element, index]));
    for (const row of rows) {
      const index = positions.get(row.element);
      row.element.hidden = index === undefined || index >= limit;
    }
    for (const [index, row] of filtered.entries()) {
      row.number.textContent = String(index + 1).padStart(3, "0");
    }
    statusText.textContent = `${filtered.length} matching ${filtered.length === 1 ? "program" : "programs"}`;
    emptyState.hidden = filtered.length !== 0;
    if (limit < filtered.length) {
      loadMore.hidden = false;
      loadMore.firstChild.textContent = `Show ${Math.min(PAGE_SIZE, filtered.length - limit)} more`;
      loadMoreSpan.textContent = `${limit} / ${filtered.length}`;
    } else {
      loadMore.hidden = true;
    }
  }

  function updateRelativeTime() {
    const minutes = Math.max(0, Math.floor((Date.now() - attemptTimestamp) / 60000));
    if (minutes < 60) {
      attemptElement.textContent = `${minutes}m ago`;
      return;
    }
    const hours = Math.floor(minutes / 60);
    attemptElement.textContent = hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
  }

  searchInput.addEventListener("input", () => {
    limit = PAGE_SIZE;
    applyFilters();
  });

  for (const button of sourceButtons) {
    button.addEventListener("click", () => {
      sourceFilter = button.textContent.trim();
      for (const other of sourceButtons) {
        const pressed = other === button;
        other.setAttribute("aria-pressed", String(pressed));
        other.classList.toggle("active", pressed);
      }
      limit = PAGE_SIZE;
      applyFilters();
    });
  }

  platformSelect.addEventListener("change", () => {
    limit = PAGE_SIZE;
    applyFilters();
  });

  surfaceSelect.addEventListener("change", () => {
    limit = PAGE_SIZE;
    applyFilters();
  });

  sortSelect.addEventListener("change", () => {
    limit = PAGE_SIZE;
    if (sortSelect.value !== appliedSort) {
      reorderRows();
    }
    applyFilters();
  });

  resetButton.addEventListener("click", () => {
    searchInput.value = "";
    platformSelect.value = "All";
    surfaceSelect.value = "All";
    sourceFilter = "All";
    for (const button of sourceButtons) {
      const pressed = button.textContent.trim() === "All";
      button.setAttribute("aria-pressed", String(pressed));
      button.classList.toggle("active", pressed);
    }
    limit = PAGE_SIZE;
    applyFilters();
  });

  loadMore.addEventListener("click", () => {
    limit += PAGE_SIZE;
    applyFilters();
  });

  window.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      searchInput.focus();
    }
  });

  if (sortSelect.value !== appliedSort) {
    reorderRows();
  }
  applyFilters();
  document.documentElement.classList.add("ready");
  updateRelativeTime();
  window.setInterval(updateRelativeTime, 60000);
})();
