/* Zapis i odczyt danych. Dziś: localStorage. Później łatwo podmienić na serwer.
   Dzień = { date, jobs: [ praca, praca, ... ] }
   Praca = { place, goal, status, people:[{name,from,to}], items:[{type,text,done}], result } */
const Store = {
  KEY: 'muraven_plan_v2',
  data: {},

  unsub: null,

  REMINDERS_KEY: 'muraven_reminders_v1',
  reminders: null,

  PROJECTS_KEY: 'muraven_projects_v1',
  projectsMeta: null,

  PEOPLE_KEY: 'muraven_people_v1',
  peopleMeta: null,

  QUOTE_FORMS_KEY: 'muraven_quote_forms_v1',
  quoteForms: null,

  EXPENSES_KEY: 'muraven_expenses_v1',
  expenses: null,

  col() { return firebase.firestore().collection('days'); },

  load() {
    this.loadReminders();
    this.loadProjects();
    this.loadPeople();
    this.loadQuoteForms();
    this.loadExpenses();
    if (CLOUD_ENABLED) { this.data = {}; return; } // dane przyjdą z chmury po zalogowaniu
    try {
      const raw = localStorage.getItem(this.KEY);
      if (raw) { this.data = this.normalize(JSON.parse(raw)); this.save(); return; }
    } catch (e) { console.error('Błąd odczytu danych', e); }
    this.data = buildSampleData(mondayOf());
    this.save();
  },

  save() {
    if (CLOUD_ENABLED) return;
    localStorage.setItem(this.KEY, JSON.stringify(this.data));
  },

  /** Nasłuchuje zmian w chmurze i woła onChange przy każdej aktualizacji. */
  startSync(onChange) {
    if (!CLOUD_ENABLED || this.unsub) return;
    this.unsub = this.col().onSnapshot((snap) => {
      const raw = {};
      let cloudReminders = null;
      let cloudProjects = null;
      let cloudPeople = null;
      let cloudExpenses = null;

      snap.forEach(doc => {
        if (doc.id === '_reminders') {
          cloudReminders = doc.data();
        } else if (doc.id === '_projects') {
          cloudProjects = doc.data();
        } else if (doc.id === '_people') {
          cloudPeople = doc.data();
        } else if (doc.id === '_expenses') {
          cloudExpenses = doc.data();
        } else if (!doc.id.startsWith('_')) {
          raw[doc.id] = doc.data();
        }
      });

      this.data = this.normalize(raw);

      if (cloudReminders && (Array.isArray(cloudReminders.sections) || Array.isArray(cloudReminders.items))) {
        this.reminders = this.normalizeReminders(cloudReminders);
        localStorage.setItem(this.REMINDERS_KEY, JSON.stringify(this.reminders));
      } else if (!cloudReminders && this.reminders && firebase.auth && firebase.auth().currentUser) {
        // Jeśli baza w chmurze nie ma jeszcze _reminders, wyślij obecne lokalne
        this.saveReminders();
      }

      if (cloudProjects && (Array.isArray(cloudProjects.custom) || Array.isArray(cloudProjects.deleted) || (cloudProjects.pools && typeof cloudProjects.pools === 'object'))) {
        this.projectsMeta = {
          custom: Array.isArray(cloudProjects.custom) ? cloudProjects.custom : [],
          deleted: Array.isArray(cloudProjects.deleted) ? cloudProjects.deleted : [],
          pools: (cloudProjects.pools && typeof cloudProjects.pools === 'object') ? cloudProjects.pools : {}
        };
        localStorage.setItem(this.PROJECTS_KEY, JSON.stringify(this.projectsMeta));
      } else if (!cloudProjects && this.projectsMeta && firebase.auth && firebase.auth().currentUser) {
        this.saveProjects();
      }

      if (cloudPeople && (Array.isArray(cloudPeople.custom) || Array.isArray(cloudPeople.deleted))) {
        this.peopleMeta = {
          custom: Array.isArray(cloudPeople.custom) ? cloudPeople.custom : [],
          deleted: Array.isArray(cloudPeople.deleted) ? cloudPeople.deleted : []
        };
        localStorage.setItem(this.PEOPLE_KEY, JSON.stringify(this.peopleMeta));
      } else if (!cloudPeople && this.peopleMeta && firebase.auth && firebase.auth().currentUser) {
        this.savePeople();
      }

      if (cloudExpenses && typeof cloudExpenses === 'object') {
        this.expenses = this.normalizeExpenses(cloudExpenses);
        localStorage.setItem(this.EXPENSES_KEY, JSON.stringify(this.expenses));
      } else if (!cloudExpenses && this.expenses && firebase.auth && firebase.auth().currentUser) {
        this.saveExpenses();
      }

      onChange();
    }, (err) => { console.error(err); toast('Brak połączenia z bazą danych'); });
  },

  stopSync() {
    if (this.unsub) this.unsub();
    this.unsub = null;
    if (CLOUD_ENABLED) {
      this.data = {};
      this.reminders = null;
      this.projectsMeta = null;
      this.peopleMeta = null;
      this.quoteForms = null;
      this.expenses = null;
    }
  },

  /** Zastępuje wszystkie dane w chmurze podanymi (nie naruszając przypomnień i listy projektów). */
  replaceAll(newData) {
    this.data = newData;
    if (!CLOUD_ENABLED) return this.save();
    const batch = firebase.firestore().batch();
    Object.keys(newData).forEach(k => {
      if (!k.startsWith('_')) batch.set(this.col().doc(k), newData[k]);
    });
    this.col().get().then(snap => {
      snap.forEach(doc => {
        if (!doc.id.startsWith('_') && !newData[doc.id]) {
          batch.delete(doc.ref);
        }
      });
      return batch.commit();
    }).catch(() => toast('Nie udało się zapisać w chmurze'));
  },

  /** Przekształca tekst celu na strukturę zadań i podzadań dla starych wpisów. */
  parseGoalToTasks(goal) {
    if (!goal || typeof goal !== 'string') return [];
    const trimmed = goal.trim();
    if (!trimmed) return [];

    // np. "Płytka: - bok lewa strona - środek góra - piony dół - przeniesienie rusztowania drugi bok"
    if (trimmed.includes(':') && (trimmed.includes(' - ') || trimmed.includes('\n-') || trimmed.includes('\n•') || trimmed.includes(' • '))) {
      const colonIdx = trimmed.indexOf(':');
      const title = trimmed.slice(0, colonIdx).trim();
      const rest = trimmed.slice(colonIdx + 1);
      const subtasks = rest.split(/(?:\r?\n|\s+)(?:-|•)\s+/)
        .map(s => s.trim().replace(/^[-•]\s*/, ''))
        .filter(Boolean);
      return [{ title, subtasks }];
    }

    const lines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length > 1 && lines.slice(1).some(l => l.startsWith('-') || l.startsWith('•'))) {
      const title = lines[0].replace(/:$/, '').trim();
      const subtasks = lines.slice(1).map(l => l.replace(/^[-•]\s*/, '').trim()).filter(Boolean);
      return [{ title, subtasks }];
    }

    return [{ title: trimmed, subtasks: [] }];
  },

  /** Normalizuje pojedynczą pracę (zapewnia istnienie tasks[] i spójność goal). */
  normalizeJob(j) {
    let tasks = Array.isArray(j.tasks) ? j.tasks : [];
    if (!tasks.length && j.goal) {
      tasks = this.parseGoalToTasks(j.goal);
    }
    tasks = tasks.map(t => ({
      title: typeof t === 'string' ? t : (t.title || ''),
      subtasks: Array.isArray(t.subtasks) ? t.subtasks.map(s => String(s).trim()).filter(Boolean) : []
    })).filter(t => t.title || t.subtasks.length);

    const goal = j.goal || tasks.map(t => t.title + (t.subtasks.length ? ': ' + t.subtasks.join(', ') : '')).join('; ');

    return {
      place: j.place || '',
      goal,
      tasks,
      status: j.status || 'plan',
      people: j.people || [],
      items: j.items || [],
      result: j.result || ''
    };
  },

  /** Zamienia stary format (1 praca w dniu) na nowy (lista prac ze strukturą zadań). */
  normalize(data) {
    const out = {};
    Object.entries(data || {}).forEach(([key, day]) => {
      let jobs = [];
      if (Array.isArray(day.jobs)) {
        jobs = day.jobs.map(j => this.normalizeJob(j));
      } else {
        const j = this.normalizeJob(day);
        if (this.jobHasContent(j)) jobs.push(j);
      }
      out[key] = { date: key, jobs, dismissed: !!day.dismissed };
    });
    return out;
  },

  emptyJob() {
    return { place: '', goal: '', tasks: [{ title: '', subtasks: [] }], status: 'plan', people: [], items: [], result: '' };
  },

  jobHasContent(j) {
    const hasTasks = Array.isArray(j.tasks) && j.tasks.some(t => t.title || (t.subtasks && t.subtasks.length));
    return !!(j.place || hasTasks || j.goal || j.people.length || j.items.length);
  },

  empty(key) {
    return { date: key, jobs: [], dismissed: false };
  },

  get(key) {
    const day = this.data[key] || this.empty(key);
    if (!Array.isArray(day.jobs)) day.jobs = [];
    if (day.dismissed === undefined) day.dismissed = false;
    return day;
  },

  isDismissed(key) {
    return !!(this.data[key] && this.data[key].dismissed);
  },

  setDismissed(key, dismissed) {
    const day = this.get(key);
    day.dismissed = !!dismissed;
    this.set(key, day);
  },

  set(key, day) {
    this.data[key] = day;
    this.save();
    if (CLOUD_ENABLED) {
      this.col().doc(key).set(JSON.parse(JSON.stringify(day)))
        .catch(() => toast('Nie udało się zapisać w chmurze'));
    }
  },

  FIXED_REMINDER_SECTIONS: [
    { id: 'sec-visible', name: 'Wyświetlane', color: '#2563eb' },
    { id: 'sec-hidden', name: 'Nie wyświetlane', color: '#64748b' }
  ],

  normalizeReminders(raw) {
    const fixed = this.FIXED_REMINDER_SECTIONS.map(s => ({ ...s }));
    const rawItems = Array.isArray(raw?.items) ? raw.items : [];
    const items = rawItems.map(item => {
      if (!item || typeof item !== 'object') return null;
      const secId = (item.sectionId === 'sec-hidden') ? 'sec-hidden' : 'sec-visible';
      return {
        ...item,
        sectionId: secId
      };
    }).filter(Boolean);
    return { sections: fixed, items };
  },

  defaultReminders() {
    return this.normalizeReminders({
      items: []
    });
  },

  loadReminders() {
    try {
      const raw = localStorage.getItem(this.REMINDERS_KEY);
      if (raw) {
        this.reminders = this.normalizeReminders(JSON.parse(raw));
        return this.reminders;
      }
    } catch (e) { console.error('Błąd odczytu przypomnień', e); }
    this.reminders = this.defaultReminders();
    if (!CLOUD_ENABLED) {
      this.saveReminders();
    }
    return this.reminders;
  },

  saveReminders() {
    if (!this.reminders) return;
    localStorage.setItem(this.REMINDERS_KEY, JSON.stringify(this.reminders));
    if (CLOUD_ENABLED && firebase.firestore && firebase.auth && firebase.auth().currentUser) {
      this.col().doc('_reminders').set(JSON.parse(JSON.stringify(this.reminders)))
        .catch((err) => console.error('Błąd zapisu przypomnień w chmurze', err));
    }
  },

  loadProjects() {
    try {
      const raw = localStorage.getItem(this.PROJECTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.projectsMeta = {
          custom: Array.isArray(parsed?.custom) ? parsed.custom : [],
          deleted: Array.isArray(parsed?.deleted) ? parsed.deleted : [],
          pools: (parsed?.pools && typeof parsed.pools === 'object') ? parsed.pools : {}
        };
        return this.projectsMeta;
      }
    } catch (e) { console.error('Błąd odczytu projektów', e); }
    this.projectsMeta = { custom: [], deleted: [], pools: {} };
    if (!CLOUD_ENABLED) {
      this.saveProjects();
    }
    return this.projectsMeta;
  },

  saveProjects() {
    if (!this.projectsMeta) return;
    localStorage.setItem(this.PROJECTS_KEY, JSON.stringify(this.projectsMeta));
    if (CLOUD_ENABLED && firebase.firestore && firebase.auth && firebase.auth().currentUser) {
      this.col().doc('_projects').set(JSON.parse(JSON.stringify(this.projectsMeta)))
        .catch((err) => console.error('Błąd zapisu projektów w chmurze', err));
    }
  },

  /** Zwraca posortowaną listę aktywnych projektów (z historii + dodane ręcznie, z pominięciem usuniętych). */
  getProjects() {
    if (!this.projectsMeta) this.loadProjects();
    const deletedLower = new Set(
      (this.projectsMeta.deleted || []).map(p => String(p).trim().toLowerCase()).filter(Boolean)
    );
    const map = new Map(); // lower -> original

    (this.projectsMeta.custom || []).forEach(p => {
      const trimmed = String(p || '').trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      if (!deletedLower.has(lower)) {
        map.set(lower, trimmed);
      }
    });

    Object.values(this.data || {}).forEach(d => {
      (d.jobs || []).forEach(j => {
        const trimmed = (j.place || '').trim();
        if (!trimmed) return;
        const lower = trimmed.toLowerCase();
        if (!deletedLower.has(lower) && !map.has(lower)) {
          map.set(lower, trimmed);
        }
      });
    });

    return [...map.values()].sort((a, b) => a.localeCompare(b, 'pl'));
  },

  /** Dodaje projekt do listy (i przywraca, jeśli był wcześniej usunięty). */
  ensureProject(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return false;
    if (!this.projectsMeta) this.loadProjects();
    const lower = trimmed.toLowerCase();

    let changed = false;
    const prevDelLen = this.projectsMeta.deleted.length;
    this.projectsMeta.deleted = this.projectsMeta.deleted.filter(
      p => String(p).trim().toLowerCase() !== lower
    );
    if (this.projectsMeta.deleted.length !== prevDelLen) changed = true;

    const existingIdx = this.projectsMeta.custom.findIndex(
      p => String(p).trim().toLowerCase() === lower
    );
    if (existingIdx === -1) {
      this.projectsMeta.custom.push(trimmed);
      changed = true;
    } else if (this.projectsMeta.custom[existingIdx] !== trimmed) {
      this.projectsMeta.custom[existingIdx] = trimmed;
      changed = true;
    }

    if (changed) this.saveProjects();
    return true;
  },

  /** Usuwa projekt z listy podpowiedzi (ukrywa go także jeśli występował w starszych wpisach). */
  deleteProject(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return false;
    if (!this.projectsMeta) this.loadProjects();
    const lower = trimmed.toLowerCase();

    this.projectsMeta.custom = this.projectsMeta.custom.filter(
      p => String(p).trim().toLowerCase() !== lower
    );
    const alreadyDeleted = this.projectsMeta.deleted.some(
      p => String(p).trim().toLowerCase() === lower
    );
    if (!alreadyDeleted) {
      this.projectsMeta.deleted.push(trimmed);
    }
    if (this.projectsMeta.pools && this.projectsMeta.pools[lower]) {
      delete this.projectsMeta.pools[lower];
    }
    this.saveProjects();
    return true;
  },

  /** Pobiera ręcznie ustawioną pulę godzin RBH oraz godziny zachowane sprzed resetu dla projektu. */
  getProjectPoolConfig(name) {
    const lower = String(name || '').trim().toLowerCase();
    if (!lower) return { poolRbh: 0, carriedRbh: 0 };
    if (!this.projectsMeta) this.loadProjects();
    if (!this.projectsMeta.pools) this.projectsMeta.pools = {};
    const cfg = this.projectsMeta.pools[lower];
    return {
      poolRbh: Math.max(0, Math.round((parseFloat(cfg?.poolRbh) || 0) * 10) / 10),
      carriedRbh: Math.max(0, Math.round((parseFloat(cfg?.carriedRbh) || 0) * 10) / 10)
    };
  },

  /** Zapisuje ręcznie wprowadzoną pulę godzin (oraz opcjonalnie godziny sprzed resetu) w chmurze Firebase. */
  setProjectPoolConfig(name, { poolRbh, carriedRbh }) {
    const trimmed = String(name || '').trim();
    const lower = trimmed.toLowerCase();
    if (!lower) return false;
    if (!this.projectsMeta) this.loadProjects();
    if (!this.projectsMeta.pools) this.projectsMeta.pools = {};
    const prev = this.getProjectPoolConfig(trimmed);
    this.projectsMeta.pools[lower] = {
      poolRbh: poolRbh !== undefined ? Math.max(0, Math.round((parseFloat(String(poolRbh).replace(',', '.')) || 0) * 10) / 10) : prev.poolRbh,
      carriedRbh: carriedRbh !== undefined ? Math.max(0, Math.round((parseFloat(String(carriedRbh).replace(',', '.')) || 0) * 10) / 10) : prev.carriedRbh,
      updatedAt: Date.now()
    };
    this.saveProjects();
    return true;
  },

  /** Zlicza aktualnie wpisane godziny (RBH) w aplikacji dla wskazanego projektu. */
  getProjectLiveHours(name) {
    const lower = String(name || '').trim().toLowerCase();
    if (!lower) return 0;
    let sum = 0;
    Object.values(this.data || {}).forEach(day => {
      (day?.jobs || []).forEach(job => {
        if (job.status === 'moved') return;
        const proj = (job.place || 'Prace ogólne').trim().toLowerCase();
        if (proj !== lower) return;
        (job.people || []).forEach(p => {
          sum += personHours(p).hours;
        });
      });
    });
    return Math.round(sum * 10) / 10;
  },

  /** Przed wyczyszczeniem tabeli godzin dopisuje wyrobione godziny do stanu bazowego projektów, aby pasek nie spadł do zera. */
  preserveProjectHoursBeforeReset() {
    if (!this.projectsMeta) this.loadProjects();
    if (!this.projectsMeta.pools) this.projectsMeta.pools = {};
    const activeProjects = this.getProjects();
    let changed = false;
    activeProjects.forEach(pName => {
      const live = this.getProjectLiveHours(pName);
      if (live > 0) {
        const lower = pName.trim().toLowerCase();
        const prev = this.getProjectPoolConfig(pName);
        this.projectsMeta.pools[lower] = {
          poolRbh: prev.poolRbh,
          carriedRbh: Math.round((prev.carriedRbh + live) * 10) / 10,
          updatedAt: Date.now()
        };
        changed = true;
      }
    });
    if (changed) this.saveProjects();
  },

  /** Zmienia nazwę projektu na liście oraz aktualizuje istniejące wpisy z tą nazwą budowy. */
  renameProject(oldName, newName) {
    const oldTrim = String(oldName || '').trim();
    const newTrim = String(newName || '').trim();
    if (!oldTrim || !newTrim) return false;
    if (!this.projectsMeta) this.loadProjects();

    const oldLower = oldTrim.toLowerCase();
    const newLower = newTrim.toLowerCase();

    this.projectsMeta.custom = this.projectsMeta.custom.filter(
      p => String(p).trim().toLowerCase() !== oldLower && String(p).trim().toLowerCase() !== newLower
    );
    this.projectsMeta.custom.push(newTrim);

    this.projectsMeta.deleted = this.projectsMeta.deleted.filter(
      p => String(p).trim().toLowerCase() !== newLower
    );
    if (oldLower !== newLower) {
      const alreadyDel = this.projectsMeta.deleted.some(p => String(p).trim().toLowerCase() === oldLower);
      if (!alreadyDel) this.projectsMeta.deleted.push(oldTrim);
    }

    // Zaktualizuj również istniejące dni, które miały przypisany stary projekt
    Object.keys(this.data || {}).forEach(date => {
      const day = this.get(date);
      if (!day || !Array.isArray(day.jobs)) return;
      let dayChanged = false;
      day.jobs.forEach(job => {
        if ((job.place || '').trim().toLowerCase() === oldLower) {
          job.place = newTrim;
          dayChanged = true;
        }
      });
      if (dayChanged) {
        this.set(date, day);
      }
    });

    if (this.projectsMeta.pools && this.projectsMeta.pools[oldLower]) {
      this.projectsMeta.pools[newLower] = {
        ...this.projectsMeta.pools[oldLower],
        updatedAt: Date.now()
      };
      if (oldLower !== newLower) delete this.projectsMeta.pools[oldLower];
    }
    this.saveProjects();
    return true;
  },

  /* ---------- Lista pracowników (Imię i nazwisko) ---------- */
  loadPeople() {
    try {
      const raw = localStorage.getItem(this.PEOPLE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.peopleMeta = {
          custom: Array.isArray(parsed?.custom) ? parsed.custom : [],
          deleted: Array.isArray(parsed?.deleted) ? parsed.deleted : []
        };
        return this.peopleMeta;
      }
    } catch (e) { console.error('Błąd odczytu listy pracowników', e); }
    this.peopleMeta = { custom: [], deleted: [] };
    if (!CLOUD_ENABLED) {
      this.savePeople();
    }
    return this.peopleMeta;
  },

  savePeople() {
    if (!this.peopleMeta) return;
    localStorage.setItem(this.PEOPLE_KEY, JSON.stringify(this.peopleMeta));
    if (CLOUD_ENABLED && firebase.firestore && firebase.auth && firebase.auth().currentUser) {
      this.col().doc('_people').set(JSON.parse(JSON.stringify(this.peopleMeta)))
        .catch((err) => console.error('Błąd zapisu listy pracowników w chmurze', err));
    }
  },

  /** Zwraca posortowaną listę aktywnych pracowników (z historii + dodani ręcznie, z pominięciem usuniętych). */
  getPeople() {
    if (!this.peopleMeta) this.loadPeople();
    const deletedLower = new Set(
      (this.peopleMeta.deleted || []).map(p => String(p).trim().toLowerCase()).filter(Boolean)
    );
    const map = new Map(); // lower -> original

    (this.peopleMeta.custom || []).forEach(p => {
      const trimmed = String(p || '').trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      if (!deletedLower.has(lower)) {
        map.set(lower, trimmed);
      }
    });

    Object.values(this.data || {}).forEach(d => {
      (d.jobs || []).forEach(j => {
        (j.people || []).forEach(p => {
          const trimmed = (p.name || '').trim();
          if (!trimmed) return;
          const lower = trimmed.toLowerCase();
          if (!deletedLower.has(lower) && !map.has(lower)) {
            map.set(lower, trimmed);
          }
        });
      });
    });

    return [...map.values()].sort((a, b) => a.localeCompare(b, 'pl'));
  },

  /** Dodaje pracownika do listy (i przywraca, jeśli był wcześniej usunięty). */
  ensurePerson(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return false;
    if (!this.peopleMeta) this.loadPeople();
    const lower = trimmed.toLowerCase();

    let changed = false;
    const prevDelLen = this.peopleMeta.deleted.length;
    this.peopleMeta.deleted = this.peopleMeta.deleted.filter(
      p => String(p).trim().toLowerCase() !== lower
    );
    if (this.peopleMeta.deleted.length !== prevDelLen) changed = true;

    const existingIdx = this.peopleMeta.custom.findIndex(
      p => String(p).trim().toLowerCase() === lower
    );
    if (existingIdx === -1) {
      this.peopleMeta.custom.push(trimmed);
      changed = true;
    } else if (this.peopleMeta.custom[existingIdx] !== trimmed) {
      this.peopleMeta.custom[existingIdx] = trimmed;
      changed = true;
    }

    if (changed) this.savePeople();
    return true;
  },

  /** Usuwa pracownika z listy podpowiedzi (ukrywa go także jeśli występował w starszych wpisach). */
  deletePerson(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return false;
    if (!this.peopleMeta) this.loadPeople();
    const lower = trimmed.toLowerCase();

    this.peopleMeta.custom = this.peopleMeta.custom.filter(
      p => String(p).trim().toLowerCase() !== lower
    );
    const alreadyDeleted = this.peopleMeta.deleted.some(
      p => String(p).trim().toLowerCase() === lower
    );
    if (!alreadyDeleted) {
      this.peopleMeta.deleted.push(trimmed);
    }
    this.savePeople();
    return true;
  },

  /** Zmienia imię/nazwisko pracownika na liście oraz aktualizuje istniejące wpisy z tą osobą. */
  renamePerson(oldName, newName) {
    const oldTrim = String(oldName || '').trim();
    const newTrim = String(newName || '').trim();
    if (!oldTrim || !newTrim) return false;
    if (!this.peopleMeta) this.loadPeople();

    const oldLower = oldTrim.toLowerCase();
    const newLower = newTrim.toLowerCase();

    this.peopleMeta.custom = this.peopleMeta.custom.filter(
      p => String(p).trim().toLowerCase() !== oldLower && String(p).trim().toLowerCase() !== newLower
    );
    this.peopleMeta.custom.push(newTrim);

    this.peopleMeta.deleted = this.peopleMeta.deleted.filter(
      p => String(p).trim().toLowerCase() !== newLower
    );
    if (oldLower !== newLower) {
      const alreadyDel = this.peopleMeta.deleted.some(p => String(p).trim().toLowerCase() === oldLower);
      if (!alreadyDel) this.peopleMeta.deleted.push(oldTrim);
    }

    // Zaktualizuj również istniejące wpisy, które miały przypisanego tego pracownika
    Object.keys(this.data || {}).forEach(date => {
      const day = this.get(date);
      if (!day || !Array.isArray(day.jobs)) return;
      let dayChanged = false;
      day.jobs.forEach(job => {
        (job.people || []).forEach(person => {
          if ((person.name || '').trim().toLowerCase() === oldLower) {
            person.name = newTrim;
            dayChanged = true;
          }
        });
      });
      if (dayChanged) {
        this.set(date, day);
      }
    });

    this.savePeople();
    return true;
  },

  /* ---------- Formularze Wyceny (Wizja lokalna / Ustalenia prac) ---------- */
  loadQuoteForms() {
    try {
      const raw = localStorage.getItem(this.QUOTE_FORMS_KEY);
      if (raw) {
        this.quoteForms = JSON.parse(raw);
        if (!Array.isArray(this.quoteForms)) this.quoteForms = [];
        return this.quoteForms;
      }
    } catch (e) { console.error('Błąd odczytu formularzy wycen', e); }
    this.quoteForms = [];
    if (!CLOUD_ENABLED) {
      this.saveQuoteForms();
    }
    return this.quoteForms;
  },

  saveQuoteForms() {
    if (!this.quoteForms) return;
    localStorage.setItem(this.QUOTE_FORMS_KEY, JSON.stringify(this.quoteForms));
  },

  getQuoteForms() {
    if (!this.quoteForms) this.loadQuoteForms();
    return Array.isArray(this.quoteForms) ? this.quoteForms : [];
  },

  saveQuoteFormEntry(entry) {
    if (!this.quoteForms) this.loadQuoteForms();
    const existingIdx = this.quoteForms.findIndex(q => q.id === entry.id);
    if (existingIdx !== -1) {
      this.quoteForms[existingIdx] = entry;
    } else {
      this.quoteForms.unshift(entry);
    }
    this.saveQuoteForms();
    return entry;
  },

  deleteQuoteFormEntry(id) {
    if (!this.quoteForms) this.loadQuoteForms();
    this.quoteForms = this.quoteForms.filter(q => q.id !== id);
    this.saveQuoteForms();
    return true;
  },

  addHoursEntry({ date, name, from, to, project, note }) {
    if (!date || !name || !from || !to) return false;
    const day = this.get(date);
    const projName = (project || '').trim() || 'Prace ogólne';
    const empName = name.trim();
    this.ensureProject(projName);
    this.ensurePerson(empName);

    // Znajdź istniejącą pracę z tym projektem lub stwórz nową
    let job = day.jobs.find(j => (j.place || '').toLowerCase() === projName.toLowerCase());
    if (!job) {
      job = {
        place: projName,
        goal: '',
        tasks: [],
        status: 'plan',
        people: [],
        items: [],
        result: ''
      };
      day.jobs.push(job);
    }

    job.people.push({
      name: empName,
      from: from,
      to: to,
      realFrom: from,
      realTo: to,
      note: (note || '').trim()
    });

    this.set(date, day);
    return true;
  },

  /* ---------- Wydatki / Spis finansów ---------- */
  DEFAULT_EXPENSE_CARDS: ['Karta firmowa', 'Karta prywatna', 'Gotówka', 'Przelew'],
  DEFAULT_EXPENSE_CATEGORIES: ['Materiały budowlane', 'Paliwo', 'Narzędzia i sprzęt', 'Transport / dostawa', 'Podwykonawcy / usługi', 'Biuro i opłaty', 'Inne'],

  normalizeExpenses(raw) {
    const cards = Array.isArray(raw?.cards)
      ? [...new Set(raw.cards.map(c => String(c || '').trim()).filter(Boolean))]
      : [...this.DEFAULT_EXPENSE_CARDS];
    const categories = Array.isArray(raw?.categories) && raw.categories.length
      ? [...new Set(raw.categories.map(c => String(c || '').trim()).filter(Boolean))]
      : [...this.DEFAULT_EXPENSE_CATEGORIES];
    const items = Array.isArray(raw?.items)
      ? raw.items.filter(it => it && typeof it === 'object').map(it => ({
          id: it.id || ('exp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
          date: String(it.date || dateKey(new Date())),
          amount: Math.round((parseFloat(it.amount) || 0) * 100) / 100,
          card: String(it.card || cards[0] || 'Karta firmowa').trim(),
          project: String(it.project || 'Koszty ogólne (Firma)').trim(),
          category: String(it.category || 'Inne').trim(),
          note: String(it.note || '').trim(),
          createdAt: Number(it.createdAt) || Date.now()
        }))
      : [];
    return { cards, categories, items };
  },

  loadExpenses() {
    try {
      const raw = localStorage.getItem(this.EXPENSES_KEY);
      if (raw) {
        this.expenses = this.normalizeExpenses(JSON.parse(raw));
        return this.expenses;
      }
    } catch (e) { console.error('Błąd odczytu wydatków', e); }
    this.expenses = this.normalizeExpenses({});
    if (!CLOUD_ENABLED) {
      this.saveExpenses();
    }
    return this.expenses;
  },

  saveExpenses() {
    if (!this.expenses) return;
    localStorage.setItem(this.EXPENSES_KEY, JSON.stringify(this.expenses));
    if (CLOUD_ENABLED && firebase.firestore && firebase.auth && firebase.auth().currentUser) {
      this.col().doc('_expenses').set(JSON.parse(JSON.stringify(this.expenses)))
        .catch((err) => console.error('Błąd zapisu wydatków w chmurze', err));
    }
  },

  addExpense({ date, amount, card, project, category, note }) {
    if (!this.expenses) this.loadExpenses();
    const item = {
      id: 'exp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      date: date || dateKey(new Date()),
      amount: Math.round((parseFloat(amount) || 0) * 100) / 100,
      card: String(card || '').trim() || this.expenses.cards[0] || 'Karta firmowa',
      project: String(project || '').trim() || 'Koszty ogólne (Firma)',
      category: String(category || '').trim() || 'Inne',
      note: String(note || '').trim(),
      createdAt: Date.now()
    };
    this.expenses.items.unshift(item);
    this.saveExpenses();
    return item;
  },

  updateExpense(id, fields) {
    if (!this.expenses) this.loadExpenses();
    const item = this.expenses.items.find(x => x.id === id);
    if (!item) return null;
    if (fields.date !== undefined) item.date = fields.date;
    if (fields.amount !== undefined) item.amount = Math.round((parseFloat(fields.amount) || 0) * 100) / 100;
    if (fields.card !== undefined) item.card = String(fields.card || '').trim();
    if (fields.project !== undefined) item.project = String(fields.project || '').trim();
    if (fields.category !== undefined) item.category = String(fields.category || '').trim();
    if (fields.note !== undefined) item.note = String(fields.note || '').trim();
    this.saveExpenses();
    return item;
  },

  deleteExpense(id) {
    if (!this.expenses) this.loadExpenses();
    this.expenses.items = this.expenses.items.filter(x => x.id !== id);
    this.saveExpenses();
    return true;
  },

  clearExpenses() {
    if (!this.expenses) this.loadExpenses();
    this.expenses.items = [];
    this.saveExpenses();
    return true;
  },

  addExpenseCard(name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    if (!this.expenses) this.loadExpenses();
    if (!this.expenses.cards.some(c => c.toLowerCase() === clean.toLowerCase())) {
      this.expenses.cards.push(clean);
      this.saveExpenses();
    }
    return true;
  },

  renameExpenseCard(oldName, newName) {
    const oldTrim = String(oldName || '').trim();
    const newTrim = String(newName || '').trim();
    if (!oldTrim || !newTrim) return false;
    if (!this.expenses) this.loadExpenses();
    const oldLower = oldTrim.toLowerCase();
    const newLower = newTrim.toLowerCase();
    this.expenses.cards = this.expenses.cards.filter(c => c.toLowerCase() !== oldLower && c.toLowerCase() !== newLower);
    this.expenses.cards.push(newTrim);
    this.expenses.items.forEach(it => {
      if (String(it.card || '').trim().toLowerCase() === oldLower) {
        it.card = newTrim;
      }
    });
    this.saveExpenses();
    return true;
  },

  deleteExpenseCard(name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    if (!this.expenses) this.loadExpenses();
    const lower = clean.toLowerCase();
    this.expenses.cards = this.expenses.cards.filter(c => c.toLowerCase() !== lower);
    this.saveExpenses();
    return true;
  },

  addExpenseCategory(name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    if (!this.expenses) this.loadExpenses();
    if (!this.expenses.categories.some(c => c.toLowerCase() === clean.toLowerCase())) {
      this.expenses.categories.push(clean);
      this.saveExpenses();
    }
    return true;
  },

  exportJson() {
    return JSON.stringify({
      days: this.data,
      reminders: this.reminders || this.loadReminders(),
      projectsMeta: this.projectsMeta || this.loadProjects(),
      peopleMeta: this.peopleMeta || this.loadPeople(),
      quoteForms: this.quoteForms || this.loadQuoteForms(),
      expenses: this.expenses || this.loadExpenses()
    }, null, 2);
  },

  importJson(text) {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') throw new Error('Zły format');
    if (parsed.days) {
      this.replaceAll(this.normalize(parsed.days));
      if (parsed.reminders) {
        this.reminders = this.normalizeReminders(parsed.reminders);
        this.saveReminders();
      }
      if (parsed.projectsMeta) {
        this.projectsMeta = {
          custom: Array.isArray(parsed.projectsMeta.custom) ? parsed.projectsMeta.custom : [],
          deleted: Array.isArray(parsed.projectsMeta.deleted) ? parsed.projectsMeta.deleted : [],
          pools: (parsed.projectsMeta.pools && typeof parsed.projectsMeta.pools === 'object') ? parsed.projectsMeta.pools : {}
        };
        this.saveProjects();
      }
      if (parsed.peopleMeta) {
        this.peopleMeta = {
          custom: Array.isArray(parsed.peopleMeta.custom) ? parsed.peopleMeta.custom : [],
          deleted: Array.isArray(parsed.peopleMeta.deleted) ? parsed.peopleMeta.deleted : []
        };
        this.savePeople();
      }
      if (parsed.quoteForms && Array.isArray(parsed.quoteForms)) {
        this.quoteForms = parsed.quoteForms;
        this.saveQuoteForms();
      }
      if (parsed.expenses && typeof parsed.expenses === 'object') {
        this.expenses = this.normalizeExpenses(parsed.expenses);
        this.saveExpenses();
      }
    } else {
      this.replaceAll(this.normalize(parsed));
    }
  },

  resetToSample() {
    this.replaceAll(buildSampleData(mondayOf()));
    this.reminders = this.defaultReminders();
    this.saveReminders();
  }
};
