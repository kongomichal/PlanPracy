/* Moduł „Przypomnienia” — dwie stałe listy wyświetlane jednocześnie:
   1. Wyświetlane (sec-visible) — widoczne również na pulpicie głównym nad wszystkimi okienkami
   2. Nie wyświetlane (sec-hidden) — ukryte na pulpicie głównym
   + Archiwum ukończonych zadań */
const Reminders = {
  SEC_VISIBLE: 'sec-visible',
  SEC_HIDDEN: 'sec-hidden',
  showArchive: false,

  data() {
    if (!Store.reminders) Store.loadReminders();
    return Store.reminders;
  },

  save() {
    Store.saveReminders();
    this.render();
    if (typeof App !== 'undefined' && App.updateDashboardStats) {
      App.updateDashboardStats();
    }
  },

  activeCount() {
    const items = this.data().items || [];
    return items.filter(i => !i.done).length;
  },

  getSectionBadge(sectionId) {
    const isHidden = sectionId === this.SEC_HIDDEN;
    const label = isHidden ? 'Nie wyświetlane' : 'Wyświetlane';
    const color = isHidden ? '#64748b' : '#2563eb';
    return `
      <span class="rem-sec-badge" style="color:${color}; background:${color}18; border-color:${color}40;">
        <span class="rem-sec-badge-dot" style="background:${color}"></span>
        <span class="rem-sec-badge-name">${label}</span>
      </span>
    `;
  },

  addItem(text, sectionId = null, parentId = null) {
    const clean = (text || '').trim();
    if (!clean) return;
    const parent = parentId ? this.data().items.find(p => p.id === parentId) : null;
    const secId = parent
      ? (parent.sectionId === this.SEC_HIDDEN ? this.SEC_HIDDEN : this.SEC_VISIBLE)
      : (sectionId === this.SEC_HIDDEN ? this.SEC_HIDDEN : this.SEC_VISIBLE);

    const item = {
      id: 'rem-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
      sectionId: secId,
      text: clean,
      done: false,
      parentId: parentId || null,
      createdAt: Date.now()
    };
    this.data().items.push(item);
    this.save();
    toast(secId === this.SEC_VISIBLE ? 'Dodano do „Wyświetlane”' : 'Dodano do „Nie wyświetlane”');
  },

  moveItem(id, targetSectionId) {
    const items = this.data().items || [];
    const item = items.find(i => i.id === id);
    if (!item) return;
    const target = targetSectionId === this.SEC_HIDDEN ? this.SEC_HIDDEN : this.SEC_VISIBLE;
    if (item.sectionId === target) return;

    // Zbierz dany element i wszystkie jego zagnieżdżone podzadania
    const toMove = new Set([id]);
    let added = true;
    while (added) {
      added = false;
      items.forEach(i => {
        if (i.parentId && toMove.has(i.parentId) && !toMove.has(i.id)) {
          toMove.add(i.id);
          added = true;
        }
      });
    }

    items.forEach(i => {
      if (toMove.has(i.id)) {
        i.sectionId = target;
      }
    });
    // Jeśli przeniesiono podzadanie bez rodzica, odepnij parentId
    if (item.parentId && !toMove.has(item.parentId)) {
      item.parentId = null;
    }

    this.save();
    toast(target === this.SEC_VISIBLE ? 'Przeniesiono do „Wyświetlane”' : 'Przeniesiono do „Nie wyświetlane”');
  },

  toggleDone(id, isDone) {
    const item = this.data().items.find(i => i.id === id);
    if (!item) return;
    item.done = isDone;
    item.doneAt = isDone ? Date.now() : null;

    if (isDone) {
      this.data().items.filter(i => i.parentId === id).forEach(child => {
        child.done = true;
        child.doneAt = Date.now();
      });
      toast('Zadanie przeniesione do Archiwum', 'Cofnij', () => this.toggleDone(id, false));
    } else {
      if (item.parentId) {
        const parent = this.data().items.find(i => i.id === item.parentId);
        if (parent && parent.done) {
          parent.done = false;
          parent.doneAt = null;
        }
      }
      toast('Przywrócono przypomnienie');
    }
    this.save();
  },

  removeItem(id) {
    if (!confirm('Usunąć to przypomnienie na stałe?')) return;
    const d = this.data();
    d.items = d.items.filter(i => i.id !== id && i.parentId !== id);
    this.save();
    toast('Przypomnienie usunięte');
  },

  clearArchive() {
    if (!confirm('Czy na pewno wyczyścić całe archiwum ukończonych przypomnień?')) return;
    const d = this.data();
    d.items = d.items.filter(i => !i.done);
    this.save();
    toast('Archiwum wyczyszczone');
  },

  /* ---------- Renderowanie ---------- */
  render() {
    const items = this.data().items || [];
    const visibleActive = items.filter(i => !i.done && i.sectionId !== this.SEC_HIDDEN);
    const hiddenActive = items.filter(i => !i.done && i.sectionId === this.SEC_HIDDEN);
    const archivedItems = items.filter(i => i.done);

    // 1. Liczniki przy obu listach
    const visCountEl = $('remVisibleCount');
    if (visCountEl) visCountEl.textContent = visibleActive.length;
    const hidCountEl = $('remHiddenCount');
    if (hidCountEl) hidCountEl.textContent = hiddenActive.length;

    // 2. Lista „Wyświetlane”
    const visListEl = $('remindersListVisible');
    if (visListEl) {
      const rootVis = visibleActive.filter(i => !i.parentId || !visibleActive.some(p => p.id === i.parentId));
      if (!rootVis.length) {
        visListEl.innerHTML = `<div class="rem-empty">Brak przypomnień na liście „Wyświetlane”. Dodaj powyżej, aby wyświetlały się na pulpicie głównym.</div>`;
      } else {
        visListEl.innerHTML = rootVis.map(item => this.renderItemCard(item, visibleActive, 0, this.SEC_VISIBLE)).join('');
      }
    }

    // 3. Lista „Nie wyświetlane”
    const hidListEl = $('remindersListHidden');
    if (hidListEl) {
      const rootHid = hiddenActive.filter(i => !i.parentId || !hiddenActive.some(p => p.id === i.parentId));
      if (!rootHid.length) {
        hidListEl.innerHTML = `<div class="rem-empty">Brak przypomnień na liście „Nie wyświetlane”.</div>`;
      } else {
        hidListEl.innerHTML = rootHid.map(item => this.renderItemCard(item, hiddenActive, 0, this.SEC_HIDDEN)).join('');
      }
    }

    // 4. Pole na pulpicie głównym NAD wszystkimi okienkami (z listy „Wyświetlane”)
    this.renderDashboardBanner(visibleActive);

    // 5. Archiwum ukończonych przypomnień
    const archiveBox = $('remindersArchiveBox');
    const archiveCountEl = $('remindersArchiveCount');
    if (archiveCountEl) archiveCountEl.textContent = archivedItems.length;

    if (archiveBox) {
      archiveBox.hidden = !this.showArchive;
      if (this.showArchive) {
        if (!archivedItems.length) {
          archiveBox.innerHTML = `<div class="rem-empty">Archiwum jest puste.</div>`;
        } else {
          archiveBox.innerHTML = `
            <div class="archive-header-row">
              <span class="muted small">Zakończone zadania przeniesione do archiwum:</span>
              <button type="button" class="btn small danger" id="clearArchiveBtn">Wyczyść archiwum</button>
            </div>
            <div class="archive-items-list">
              ${archivedItems.map(i => `
                <div class="rem-item rem-item-done" data-id="${i.id}">
                  <button type="button" class="rem-checkbox checked" data-toggle-rem="${i.id}" title="Przywróć na listę aktywnych">✓</button>
                  <div class="rem-content-col">
                    <span class="rem-text">${esc(i.text)}</span>
                    ${this.getSectionBadge(i.sectionId)}
                  </div>
                  <span class="muted small">${i.doneAt ? shortDate(new Date(i.doneAt)) : ''}</span>
                  <button type="button" class="btn small icon" data-remove-rem="${i.id}" title="Usuń na stałe">✕</button>
                </div>
              `).join('')}
            </div>
          `;
        }
      }
    }
  },

  renderDashboardBanner(visibleActive) {
    const box = $('dashVisibleRemindersBox');
    if (!box) return;

    const rootItems = visibleActive.filter(i => !i.parentId || !visibleActive.some(p => p.id === i.parentId));
    const count = visibleActive.length;

    const listHtml = rootItems.length
      ? `<div class="dash-rem-list">${rootItems.map(item => this.renderDashboardItem(item, visibleActive, 0)).join('')}</div>`
      : `<div class="dash-rem-empty">Brak aktywnych przypomnień na liście „Wyświetlane”.</div>`;

    box.innerHTML = `
      <div class="dash-rem-banner ${count ? 'has-items' : 'is-empty'}">
        <div class="dash-rem-head">
          <div class="dash-rem-title">
            <span>📌 Przypomnienia</span>
            <span class="dash-rem-pill">${count}</span>
          </div>
          <button type="button" class="btn small dash-rem-open-btn" id="dashOpenRemindersBtn">Otwórz przypomnienia →</button>
        </div>
        ${listHtml}
      </div>
    `;
  },

  renderDashboardItem(item, allVisible, depth = 0) {
    const children = allVisible.filter(c => c.parentId === item.id);
    const subHtml = children.length
      ? `<div class="dash-rem-sublist">${children.map(ch => this.renderDashboardItem(ch, allVisible, depth + 1)).join('')}</div>`
      : '';
    return `
      <div class="dash-rem-row-wrap ${depth > 0 ? 'dash-rem-nested' : ''}">
        <div class="dash-rem-row">
          <button type="button" class="rem-checkbox dash-rem-chk" data-dash-toggle-rem="${item.id}" title="Odkliknij jako wykonane"></button>
          <span class="dash-rem-text">${esc(item.text)}</span>
        </div>
        ${subHtml}
      </div>
    `;
  },

  renderItemCard(item, allInSection, depth = 0, sectionId = 'sec-visible') {
    const children = allInSection.filter(c => c.parentId === item.id);
    const subtasksHtml = children.length
      ? `<div class="rem-subtasks-tree">
          ${children.map(ch => this.renderItemCard(ch, allInSection, depth + 1, sectionId)).join('')}
         </div>`
      : '';

    const isVisible = sectionId !== this.SEC_HIDDEN;
    const targetSec = isVisible ? this.SEC_HIDDEN : this.SEC_VISIBLE;
    const moveLabel = isVisible ? 'Ukryj →' : '← Wyświetl';
    const moveTitle = isVisible
      ? 'Przenieś do „Nie wyświetlane” (ukryj na pulpicie)'
      : 'Przenieś do „Wyświetlane” (pokaż na pulpicie)';

    return `
      <div class="rem-item-wrap ${depth > 0 ? 'rem-nested' : ''}">
        <div class="rem-item" data-id="${item.id}">
          <button type="button" class="rem-checkbox" data-toggle-rem="${item.id}" title="Odkliknij (przenieś do archiwum)"></button>
          <div class="rem-content-col">
            <span class="rem-text">${esc(item.text)}</span>
          </div>
          <div class="rem-item-actions">
            ${depth === 0 ? `<button type="button" class="btn small rem-move-btn" data-move-rem="${item.id}" data-move-target="${targetSec}" title="${moveTitle}">${moveLabel}</button>` : ''}
            <button type="button" class="btn small rem-add-sub-btn" data-add-sub="${item.id}" title="Dodaj podzadanie">+ Podzadanie</button>
            <button type="button" class="btn small icon rem-remove-btn" data-remove-rem="${item.id}" title="Usuń przypomnienie">✕</button>
          </div>
        </div>
        ${subtasksHtml}
      </div>
    `;
  },

  init() {
    // Dodawanie przypomnień w obu listach
    document.querySelectorAll('[data-rem-add-sec]').forEach(form => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const secId = form.dataset.remAddSec;
        const input = form.querySelector('.rem-add-input');
        const text = input ? input.value.trim() : '';
        if (text) {
          this.addItem(text, secId);
          input.value = '';
          input.focus();
        }
      });
    });

    // Obsługa kliknięć na obu listach w module Przypomnienia
    const handleListClick = (e) => {
      const toggleBtn = e.target.closest('[data-toggle-rem]');
      if (toggleBtn) {
        return this.toggleDone(toggleBtn.dataset.toggleRem, true);
      }

      const moveBtn = e.target.closest('[data-move-rem]');
      if (moveBtn) {
        return this.moveItem(moveBtn.dataset.moveRem, moveBtn.dataset.moveTarget);
      }

      const addSubBtn = e.target.closest('[data-add-sub]');
      if (addSubBtn) {
        const parentId = addSubBtn.dataset.addSub;
        const text = prompt('Wpisz zadanie podrzędne (przypomnienie w przypomnienie):');
        if (text) this.addItem(text, null, parentId);
        return;
      }

      const removeBtn = e.target.closest('[data-remove-rem]');
      if (removeBtn) {
        return this.removeItem(removeBtn.dataset.removeRem);
      }
    };

    $('remindersListVisible')?.addEventListener('click', handleListClick);
    $('remindersListHidden')?.addEventListener('click', handleListClick);

    // Obsługa kliknięć w polu przypomnień na pulpicie głównym
    $('dashVisibleRemindersBox')?.addEventListener('click', (e) => {
      if (e.target.closest('#dashOpenRemindersBtn')) {
        if (typeof App !== 'undefined' && App.goTo) App.goTo('reminders');
        return;
      }
      const toggleBtn = e.target.closest('[data-dash-toggle-rem]');
      if (toggleBtn) {
        this.toggleDone(toggleBtn.dataset.dashToggleRem, true);
      }
    });

    // Archiwum
    const archiveToggle = $('toggleArchiveBtn');
    if (archiveToggle) {
      archiveToggle.addEventListener('click', () => {
        this.showArchive = !this.showArchive;
        archiveToggle.textContent = this.showArchive ? 'Ukryj archiwum' : 'Pokaż archiwum';
        this.render();
      });
    }

    const archiveBox = $('remindersArchiveBox');
    if (archiveBox) {
      archiveBox.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('[data-toggle-rem]');
        if (toggleBtn) {
          return this.toggleDone(toggleBtn.dataset.toggleRem, false);
        }

        const removeBtn = e.target.closest('[data-remove-rem]');
        if (removeBtn) {
          return this.removeItem(removeBtn.dataset.removeRem);
        }

        if (e.target.closest('#clearArchiveBtn')) {
          return this.clearArchive();
        }
      });
    }
  }
};
