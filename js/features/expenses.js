/* Moduł „Wydatki” — prosty spis finansów i budżetu:
   Kwota · Która karta · Jaki projekt · Jaki rodzaj wydatku · Za co (opis) */
const Expenses = {
  editingId: null,
  filterMonth: 'all',
  filterProject: 'all',
  filterCard: 'all',
  filterCategory: 'all',

  data() {
    if (!Store.expenses) Store.loadExpenses();
    return Store.expenses;
  },

  fmtMoney(val) {
    const num = Number(val) || 0;
    return num.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' zł';
  },

  totalSum(items = null) {
    const list = items || (this.data().items || []);
    return list.reduce((acc, it) => acc + (parseFloat(it.amount) || 0), 0);
  },

  getProjectOptions() {
    const projects = (typeof Store.getProjects === 'function') ? Store.getProjects() : [];
    const seen = new Set();
    const out = ['Koszty ogólne (Firma)'];
    seen.add('koszty ogólne (firma)');
    projects.forEach(p => {
      const clean = String(p || '').trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        out.push(clean);
      }
    });
    // Uwzględnij też projekty zapisane już w wydatkach
    (this.data().items || []).forEach(it => {
      const clean = String(it.project || '').trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        out.push(clean);
      }
    });
    return out;
  },

  getFilteredItems() {
    const items = [...(this.data().items || [])];
    return items
      .filter(it => {
        if (this.filterMonth !== 'all' && !(it.date || '').startsWith(this.filterMonth)) return false;
        if (this.filterProject !== 'all' && (it.project || '') !== this.filterProject) return false;
        if (this.filterCard !== 'all' && (it.card || '') !== this.filterCard) return false;
        if (this.filterCategory !== 'all' && (it.category || '') !== this.filterCategory) return false;
        return true;
      })
      .sort((a, b) => {
        const cmp = String(b.date || '').localeCompare(String(a.date || ''));
        if (cmp !== 0) return cmp;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
  },

  populateSelects() {
    const d = this.data();
    const cards = d.cards || [];
    const categories = d.categories || [];
    const projects = this.getProjectOptions();

    const fill = (id, list, keepVal = true, extraFirst = null) => {
      const el = $(id);
      if (!el) return;
      const prev = keepVal ? el.value : '';
      let html = '';
      if (extraFirst) {
        html += `<option value="${esc(extraFirst.val)}">${esc(extraFirst.label)}</option>`;
      }
      html += list.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
      el.innerHTML = html;
      if (prev && [...el.options].some(o => o.value === prev)) {
        el.value = prev;
      }
    };

    fill('expCardSelect', cards);
    fill('expProjectSelect', projects);
    fill('expCategorySelect', categories);

    // Filtry
    const monthsSet = new Set();
    (d.items || []).forEach(it => {
      if (it.date && it.date.length >= 7) monthsSet.add(it.date.slice(0, 7));
    });
    const months = [...monthsSet].sort().reverse();
    const monthEl = $('expFilterMonth');
    if (monthEl) {
      const curM = this.filterMonth;
      monthEl.innerHTML = `<option value="all">Wszystkie miesiące</option>` +
        months.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
      monthEl.value = months.includes(curM) ? curM : 'all';
      if (monthEl.value !== this.filterMonth) this.filterMonth = 'all';
    }

    fill('expFilterProject', projects, false, { val: 'all', label: 'Wszystkie projekty' });
    if ($('expFilterProject')) $('expFilterProject').value = this.filterProject;

    fill('expFilterCard', cards, false, { val: 'all', label: 'Wszystkie karty' });
    if ($('expFilterCard')) $('expFilterCard').value = this.filterCard;

    fill('expFilterCategory', categories, false, { val: 'all', label: 'Wszystkie rodzaje' });
    if ($('expFilterCategory')) $('expFilterCategory').value = this.filterCategory;
  },

  render() {
    this.populateSelects();

    const dateInput = $('expDateInput');
    if (dateInput && !dateInput.value) {
      dateInput.value = dateKey(new Date());
    }

    const allItems = this.data().items || [];
    const filtered = this.getFilteredItems();
    const filteredSum = this.totalSum(filtered);

    // Podsumowanie liczbowe
    const totalEl = $('expSummaryTotal');
    if (totalEl) totalEl.textContent = this.fmtMoney(filteredSum);
    const countEl = $('expSummaryCount');
    if (countEl) countEl.textContent = `${filtered.length} ${plural(filtered.length, 'wydatek', 'wydatki', 'wydatków')}`;

    // Rozbicie wg kart i projektów (dla przefiltrowanych wydatków)
    const byCard = new Map();
    const byProj = new Map();
    filtered.forEach(it => {
      const amt = parseFloat(it.amount) || 0;
      const c = it.card || 'Inna';
      const p = it.project || 'Koszty ogólne (Firma)';
      byCard.set(c, (byCard.get(c) || 0) + amt);
      byProj.set(p, (byProj.get(p) || 0) + amt);
    });

    const cardsBox = $('expByCardChips');
    if (cardsBox) {
      if (!byCard.size) {
        cardsBox.innerHTML = `<span class="exp-chip-empty">Brak wpisów</span>`;
      } else {
        cardsBox.innerHTML = [...byCard.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `<span class="exp-chip exp-chip-card">💳 ${esc(k)}: <b>${this.fmtMoney(v)}</b></span>`)
          .join('');
      }
    }

    const projBox = $('expByProjectChips');
    if (projBox) {
      if (!byProj.size) {
        projBox.innerHTML = `<span class="exp-chip-empty">Brak wpisów</span>`;
      } else {
        projBox.innerHTML = [...byProj.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `<span class="exp-chip exp-chip-proj">🏗️ ${esc(k)}: <b>${this.fmtMoney(v)}</b></span>`)
          .join('');
      }
    }

    // Tabela wydatków
    const tbody = $('expTableBody');
    const emptyBox = $('expEmptyState');
    const tableWrap = $('expTableWrap');
    if (tbody) {
      if (!filtered.length) {
        tbody.innerHTML = '';
        if (emptyBox) {
          emptyBox.hidden = false;
          emptyBox.textContent = allItems.length
            ? 'Brak wydatków pasujących do wybranych filtrów.'
            : 'Brak zapisanych wydatków. Dodaj pierwszy wydatek w formularzu powyżej.';
        }
        if (tableWrap) tableWrap.hidden = true;
      } else {
        if (emptyBox) emptyBox.hidden = true;
        if (tableWrap) tableWrap.hidden = false;
        tbody.innerHTML = filtered.map(it => `
          <tr class="exp-row ${this.editingId === it.id ? 'is-editing' : ''}" data-exp-id="${esc(it.id)}">
            <td class="exp-cell-date" data-label="Data">${esc(it.date || '')}</td>
            <td class="exp-cell-amount" data-label="Kwota">${this.fmtMoney(it.amount)}</td>
            <td class="exp-cell-card" data-label="Karta"><span class="exp-badge exp-badge-card">💳 ${esc(it.card || '—')}</span></td>
            <td class="exp-cell-proj" data-label="Projekt"><span class="exp-badge exp-badge-proj">${esc(it.project || '—')}</span></td>
            <td class="exp-cell-cat" data-label="Rodzaj"><span class="exp-badge exp-badge-cat">${esc(it.category || '—')}</span></td>
            <td class="exp-cell-note" data-label="Za co">${it.note ? esc(it.note) : '<span class="muted">—</span>'}</td>
            <td class="exp-cell-act" data-label="Akcje">
              <button type="button" class="btn small icon" data-exp-edit="${esc(it.id)}" title="Edytuj wydatek">✏️</button>
              <button type="button" class="btn small icon" data-exp-del="${esc(it.id)}" title="Usuń wydatek">🗑️</button>
            </td>
          </tr>
        `).join('');
      }
    }

    // Tryb edycji w formularzu
    const submitBtn = $('expSubmitBtn');
    const cancelBtn = $('expCancelEditBtn');
    if (submitBtn) submitBtn.textContent = this.editingId ? '✓ Zapisz zmiany' : '+ Dodaj wydatek';
    if (cancelBtn) cancelBtn.hidden = !this.editingId;
  },

  startEdit(id) {
    const it = (this.data().items || []).find(x => x.id === id);
    if (!it) return;
    this.editingId = id;
    this.populateSelects();
    if ($('expDateInput')) $('expDateInput').value = it.date || dateKey(new Date());
    if ($('expAmountInput')) $('expAmountInput').value = it.amount;
    if ($('expCardSelect')) $('expCardSelect').value = it.card || '';
    if ($('expProjectSelect')) $('expProjectSelect').value = it.project || '';
    if ($('expCategorySelect')) $('expCategorySelect').value = it.category || '';
    if ($('expNoteInput')) $('expNoteInput').value = it.note || '';
    this.render();
    $('expAmountInput')?.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  cancelEdit() {
    this.editingId = null;
    if ($('expAmountInput')) $('expAmountInput').value = '';
    if ($('expNoteInput')) $('expNoteInput').value = '';
    if ($('expDateInput')) $('expDateInput').value = dateKey(new Date());
    this.render();
  },

  handleSubmit(e) {
    e.preventDefault();
    const date = $('expDateInput')?.value || dateKey(new Date());
    const rawAmount = String($('expAmountInput')?.value || '').replace(',', '.').trim();
    const amount = Math.round((parseFloat(rawAmount) || 0) * 100) / 100;
    const card = ($('expCardSelect')?.value || '').trim();
    const project = ($('expProjectSelect')?.value || '').trim() || 'Koszty ogólne (Firma)';
    const category = ($('expCategorySelect')?.value || '').trim() || 'Inne';
    const note = ($('expNoteInput')?.value || '').trim();

    if (!(amount > 0)) {
      toast('Wpisz poprawną kwotę większą od 0');
      $('expAmountInput')?.focus();
      return;
    }

    if (this.editingId) {
      Store.updateExpense(this.editingId, { date, amount, card, project, category, note });
      this.editingId = null;
      toast('Zaktualizowano wydatek');
    } else {
      Store.addExpense({ date, amount, card, project, category, note });
      toast(`Dodano wydatek: ${this.fmtMoney(amount)}`);
    }

    if ($('expAmountInput')) $('expAmountInput').value = '';
    if ($('expNoteInput')) $('expNoteInput').value = '';
    this.render();
    if (typeof App !== 'undefined' && App.updateDashboardStats) App.updateDashboardStats();
  },

  exportCsv() {
    const items = this.getFilteredItems();
    if (!items.length) return toast('Brak wydatków do eksportu');
    const escCsv = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Data', 'Kwota (zł)', 'Która karta', 'Projekt', 'Rodzaj wydatku', 'Za co (opis)'],
      ...items.map(it => [
        it.date || '',
        (Number(it.amount) || 0).toFixed(2).replace('.', ','),
        it.card || '',
        it.project || '',
        it.category || '',
        it.note || ''
      ])
    ];
    const csv = '\uFEFF' + rows.map(r => r.map(escCsv).join(';')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `muraven-wydatki-${dateKey(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`Wyeksportowano ${items.length} wydatków do CSV`);
  },

  init() {
    $('expForm')?.addEventListener('submit', (e) => this.handleSubmit(e));
    $('expCancelEditBtn')?.addEventListener('click', () => this.cancelEdit());

    $('expAddCardBtn')?.addEventListener('click', () => {
      const name = prompt('Wpisz nazwę nowej karty / konta (np. Karta mBank, Karta Sławek):');
      if (!name || !name.trim()) return;
      Store.addExpenseCard(name.trim());
      this.populateSelects();
      if ($('expCardSelect')) $('expCardSelect').value = name.trim();
      toast(`Dodano kartę „${name.trim()}”`);
    });

    $('expAddCategoryBtn')?.addEventListener('click', () => {
      const name = prompt('Wpisz nazwę nowego rodzaju wydatku (np. Wynajem sprzętu, Chemia):');
      if (!name || !name.trim()) return;
      Store.addExpenseCategory(name.trim());
      this.populateSelects();
      if ($('expCategorySelect')) $('expCategorySelect').value = name.trim();
      toast(`Dodano rodzaj „${name.trim()}”`);
    });

    $('expFilterMonth')?.addEventListener('change', (e) => { this.filterMonth = e.target.value; this.render(); });
    $('expFilterProject')?.addEventListener('change', (e) => { this.filterProject = e.target.value; this.render(); });
    $('expFilterCard')?.addEventListener('change', (e) => { this.filterCard = e.target.value; this.render(); });
    $('expFilterCategory')?.addEventListener('change', (e) => { this.filterCategory = e.target.value; this.render(); });
    $('expResetFiltersBtn')?.addEventListener('click', () => {
      this.filterMonth = 'all';
      this.filterProject = 'all';
      this.filterCard = 'all';
      this.filterCategory = 'all';
      this.render();
    });

    $('expTableBody')?.addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-exp-edit]');
      if (editBtn) return this.startEdit(editBtn.dataset.expEdit);

      const delBtn = e.target.closest('[data-exp-del]');
      if (delBtn) {
        if (!confirm('Usunąć ten wydatek z listy?')) return;
        const id = delBtn.dataset.expDel;
        if (this.editingId === id) this.editingId = null;
        Store.deleteExpense(id);
        this.render();
        if (typeof App !== 'undefined' && App.updateDashboardStats) App.updateDashboardStats();
        toast('Usunięto wydatek');
      }
    });

    $('expExportCsvBtn')?.addEventListener('click', () => this.exportCsv());

    $('expClearAllBtn')?.addEventListener('click', () => {
      const count = (this.data().items || []).length;
      if (!count) return toast('Brak wydatków do usunięcia');
      if (!confirm(`Czy na pewno usunąć wszystkie zapisane wydatki (${count})?`)) return;
      this.editingId = null;
      Store.clearExpenses();
      this.render();
      if (typeof App !== 'undefined' && App.updateDashboardStats) App.updateDashboardStats();
      toast('Wyczyszczono listę wydatków');
    });
  }
};

