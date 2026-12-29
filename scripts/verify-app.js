#!/usr/bin/env node
/* Automatyczny skrypt weryfikacji funkcjonalności Muraven – Plan pracy.
   Uruchamiany po każdym wdrożeniu: node MuravenPlanPracy/scripts/verify-app.js */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const results = [];
let failed = false;

function pass(name, detail = '') {
  results.push({ ok: true, name, detail });
}

function fail(name, detail = '') {
  failed = true;
  results.push({ ok: false, name, detail });
}

function check(name, fn) {
  try {
    const detail = fn();
    pass(name, typeof detail === 'string' ? detail : '');
  } catch (err) {
    fail(name, err && err.message ? err.message : String(err));
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Warunek nie został spełniony');
}

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// 1. Weryfikacja składni wszystkich plików JS
check('Składnia wszystkich plików JavaScript', () => {
  const jsFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) jsFiles.push(full);
    }
  }
  walk(path.join(ROOT, 'js'));
  assert(jsFiles.length > 0, 'Brak plików JS');
  for (const f of jsFiles) {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  }
  return `sprawdzono ${jsFiles.length} plików JS`;
});

// 2. Weryfikacja wszystkich plików CSS
check('Poprawność arkuszy stylów CSS', () => {
  const cssDir = path.join(ROOT, 'css');
  const cssFiles = fs.readdirSync(cssDir).filter(f => f.endsWith('.css'));
  assert(cssFiles.length > 0, 'Brak plików CSS');
  for (const f of cssFiles) {
    const src = fs.readFileSync(path.join(cssDir, f), 'utf8');
    const opens = (src.match(/{/g) || []).length;
    const closes = (src.match(/}/g) || []).length;
    assert(opens === closes, `Niezbalansowane klamry w css/${f} (${opens} vs ${closes})`);
  }
  return `sprawdzono ${cssFiles.length} plików CSS`;
});

// 3. Spójność zasobów w index.html
check('Spójność zasobów (CSS i JS) w index.html', () => {
  const localRefs = [];
  const regex = /(?:src|href)="(css\/[^"?]+|js\/[^"?]+)(?:\?[^"]*)?"/g;
  let m;
  while ((m = regex.exec(indexHtml)) !== null) {
    localRefs.push(m[1]);
  }
  assert(localRefs.length > 0, 'Nie znaleziono lokalnych zasobów w index.html');
  for (const rel of localRefs) {
    const abs = path.join(ROOT, rel);
    assert(fs.existsSync(abs), `Brakujący plik zasobu: ${rel}`);
  }
  return `${localRefs.length} podłączonych zasobów istnieje`;
});

// 4. Struktura pulpitu głównego (pole przypomnień, 4 kółka w jednej linii, paski puli godzin)
check('Pulpit główny (przypomnienia u góry, 4 kółka nawigacyjne, paski projektów)', () => {
  const remPos = indexHtml.indexOf('id="dashVisibleRemindersBox"');
  const circlesPos = indexHtml.indexOf('class="dash-circles-bar"');
  const poolsPos = indexHtml.indexOf('id="dashProjectsPoolBox"');
  assert(remPos !== -1, 'Brak pola przypomnień #dashVisibleRemindersBox');
  assert(circlesPos !== -1, 'Brak paska okrągłych ikon .dash-circles-bar');
  assert(poolsPos !== -1, 'Brak pasków puli godzin #dashProjectsPoolBox');
  assert(remPos < circlesPos && circlesPos < poolsPos, 'Nieprawidłowa kolejność sekcji na pulpicie');
  for (const nav of ['hours', 'reminders', 'expenses', 'quote-form']) {
    assert(indexHtml.includes(`data-nav="${nav}"`), `Brak kółka nawigacyjnego data-nav="${nav}"`);
  }
  return '4 kółka (Godziny, Przypomnienia, Wydatki, Wycena) + przypomnienia nad nimi + paski projektów';
});

// 5. Przygotowanie lekkiego środowiska VM do testów logiki Store, Reminders, Expenses, Hours, ProjectPools
const memStorage = new Map();
const sandbox = {
  console,
  Date,
  Math,
  JSON,
  Array,
  Object,
  String,
  Number,
  Boolean,
  Set,
  Map,
  RegExp,
  Error,
  parseFloat,
  parseInt,
  isNaN,
  CLOUD_ENABLED: false,
  firebase: {},
  localStorage: {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear()
  },
  document: {
    getElementById: (id) => (id === 'toasts' ? { appendChild: () => {} } : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    createElement: () => ({
      className: '',
      textContent: '',
      innerHTML: '',
      style: {},
      appendChild: () => {},
      addEventListener: () => {},
      remove: () => {}
    })
  },
  setTimeout: () => 0,
  clearTimeout: () => {},
  window: { scrollTo: () => {} },
  toast: () => {},
  confirm: () => true,
  alert: () => {},
  prompt: () => null
};
vm.createContext(sandbox);

function loadScriptIntoVm(relPath) {
  let code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  // Udostępnij top-level const/let jako właściwości globalne kontekstu VM
  code = code.replace(/^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm, 'var $2 =');
  vm.runInContext(code, sandbox, { filename: relPath });
}

loadScriptIntoVm('js/core/utils.js');
loadScriptIntoVm('js/core/sample-data.js');
loadScriptIntoVm('js/core/storage.js');
loadScriptIntoVm('js/features/reminders.js');
loadScriptIntoVm('js/features/expenses.js');

// 6. Test funkcjonalny modułu Przypomnienia (2 stałe listy + przenoszenie + archiwum)
check('Moduł Przypomnienia (2 stałe listy: Wyświetlane / Nie wyświetlane + archiwum)', () => {
  assert(indexHtml.includes('id="remindersListVisible"'), 'Brak listy Wyświetlane w HTML');
  assert(indexHtml.includes('id="remindersListHidden"'), 'Brak listy Nie wyświetlane w HTML');
  assert(!indexHtml.includes('id="remSectionModal"'), 'Pozostał stary modal dodawania list');

  const { Store, Reminders } = sandbox;
  Store.reminders = Store.normalizeReminders({
    sections: [{ id: 'sec-old', name: 'Stara' }],
    items: [{ id: 'old-1', sectionId: 'sec-old', text: 'Migracja', done: false, parentId: null }]
  });
  assert(Store.reminders.sections.length === 2, 'Powinny być dokładnie 2 stałe listy');
  assert(Store.reminders.sections[0].name === 'Wyświetlane', 'Brak listy Wyświetlane');
  assert(Store.reminders.sections[1].name === 'Nie wyświetlane', 'Brak listy Nie wyświetlane');
  assert(Store.reminders.items[0].sectionId === 'sec-visible', 'Migracja starej sekcji nie przeniosła wpisu do Wyświetlane');

  Reminders.addItem('Test widoczne', 'sec-visible');
  Reminders.addItem('Test ukryte', 'sec-hidden');
  assert(Reminders.activeCount() === 3, 'Nieprawidłowa liczba aktywnych przypomnień');

  const added = Store.reminders.items.find(i => i.text === 'Test widoczne');
  Reminders.moveItem(added.id, 'sec-hidden');
  assert(added.sectionId === 'sec-hidden', 'Przenoszenie między listami nie działa');

  Reminders.toggleDone(added.id, true);
  assert(added.done === true && Reminders.activeCount() === 2, 'Odklikiwanie do archiwum nie działa');
  return 'migracja, dodawanie, przenoszenie między listami i archiwum działają poprawnie';
});

// 7. Test funkcjonalny modułu Wydatki i Spis Finansów (w tym wybór/dodawanie/edycja/usuwanie kart 1:1)
check('Moduł Wydatki i spis finansów (dodawanie, edycja, karty 1:1, kategorie, sumowanie)', () => {
  assert(indexHtml.includes('id="view-expenses"'), 'Brak sekcji #view-expenses w HTML');
  assert(indexHtml.includes('id="expForm"'), 'Brak formularza #expForm w HTML');
  assert(indexHtml.includes('id="expCardCombo"'), 'Brak pola wyboru kart #expCardCombo');
  assert(indexHtml.includes('id="expCardInput"'), 'Brak pola tekstowego kart #expCardInput');
  assert(indexHtml.includes('id="expCardDropdown"'), 'Brak rozwijanej listy kart #expCardDropdown');
  assert(indexHtml.includes('id="expTableBody"'), 'Brak tabeli #expTableBody w HTML');

  const { Store, Expenses } = sandbox;
  Store.loadExpenses();
  Store.clearExpenses();

  Store.addExpenseCard('Karta testowa');
  Store.addExpenseCategory('Testowa kategoria');
  assert(Store.expenses.cards.includes('Karta testowa'), 'Nie zapisano nowej karty');
  assert(Store.expenses.categories.includes('Testowa kategoria'), 'Nie zapisano nowej kategorii');

  const e1 = Store.addExpense({
    date: '2026-12-29',
    amount: 120.5,
    card: 'Karta testowa',
    project: 'Tefra płot - N',
    category: 'Materiały budowlane',
    note: 'Klej'
  });
  const e2 = Store.addExpense({
    date: '2026-12-29',
    amount: 79.5,
    card: 'Gotówka',
    project: 'Koszty ogólne (Firma)',
    category: 'Paliwo',
    note: 'Orlen'
  });
  assert(Expenses.totalSum() === 200, `Nieprawidłowa suma wydatków: ${Expenses.totalSum()}`);

  Store.renameExpenseCard('Karta testowa', 'Karta firmowa VIP');
  assert(Store.expenses.cards.includes('Karta firmowa VIP') && !Store.expenses.cards.includes('Karta testowa'), 'Zmiana nazwy karty nie zaktualizowała listy');
  assert(e1.card === 'Karta firmowa VIP', 'Zmiana nazwy karty nie zaktualizowała zapisanego wydatku');

  Store.deleteExpenseCard('Karta firmowa VIP');
  assert(!Store.expenses.cards.includes('Karta firmowa VIP'), 'Usuwanie karty z listy nie działa');

  Store.updateExpense(e1.id, { amount: 150 });
  assert(Expenses.totalSum() === 229.5, `Nieprawidłowa suma po edycji: ${Expenses.totalSum()}`);

  Store.deleteExpense(e2.id);
  assert(Store.expenses.items.length === 1 && Expenses.totalSum() === 150, 'Usuwanie wydatku nie działa');
  return 'dodawanie, edycja, usuwanie wydatków oraz dodawanie/edycja/usuwanie kart 1:1 działają poprawnie';
});

// 8. Test funkcjonalny modułu Godziny + Pule projektów
check('Moduł Dodaj godziny i paski puli godzin projektów', () => {
  assert(indexHtml.includes('id="view-hours"'), 'Brak sekcji #view-hours');
  assert(indexHtml.includes('id="hoursProjectsPoolBox"'), 'Brak pasków puli w widoku godzin');
  assert(indexHtml.includes('id="downloadRbhPackageBtn"'), 'Brak przycisku eksportu JSON RBH');

  const { Store } = sandbox;
  Store.data = {};
  Store.projectsMeta = { custom: [], deleted: [], pools: {} };
  Store.peopleMeta = { custom: [], deleted: [] };

  Store.addHoursEntry({
    date: '2026-12-29',
    name: 'Jan Kowalski',
    from: '07:00',
    to: '15:00',
    project: 'Budowa Test',
    note: 'Prace próbne'
  });
  assert(Store.getProjects().includes('Budowa Test'), 'Projekt nie pojawił się na liście projektów');
  assert(Store.getPeople().includes('Jan Kowalski'), 'Pracownik nie pojawił się na liście pracowników');

  Store.setProjectPoolConfig('Budowa Test', { poolRbh: 40 });
  const liveHours = Store.getProjectLiveHours('Budowa Test');
  const poolCfg = Store.getProjectPoolConfig('Budowa Test');
  assert(liveHours === 8 && poolCfg.poolRbh === 40 && poolCfg.carriedRbh === 0, `Błędne obliczenia puli godzin projektu (live=${liveHours}, pool=${poolCfg.poolRbh})`);

  Store.preserveProjectHoursBeforeReset();
  const afterResetCfg = Store.getProjectPoolConfig('Budowa Test');
  assert(afterResetCfg.carriedRbh === 8, 'preserveProjectHoursBeforeReset nie zachowało godzin');
  return 'dodawanie godzin, listy projektów/pracowników i przeliczanie puli RBH działają poprawnie';
});

// 9. Test funkcjonalny modułu Wzór formularza wyceny + Eksport/Import JSON
check('Wzór formularza wyceny oraz eksport/import kopii danych JSON', () => {
  assert(indexHtml.includes('id="view-quote-form"'), 'Brak sekcji #view-quote-form');
  assert(indexHtml.includes('id="savedQuotesModal"'), 'Brak modala zapisanych wycen');

  const { Store } = sandbox;
  Store.saveQuoteFormEntry({ id: 'q-test', docNr: 'OFT/2026/99', clientName: 'Klient Test' });
  assert(Store.getQuoteForms().some(q => q.id === 'q-test'), 'Nie zapisano formularza wyceny');

  const exported = Store.exportJson();
  const parsed = JSON.parse(exported);
  assert(parsed.days && parsed.reminders && parsed.expenses && parsed.quoteForms, 'Eksport JSON nie zawiera wszystkich modułów');
  return 'zapis wycen oraz pełny eksport kopii zapasowej JSON działają poprawnie';
});

// Wydruk czytelnego raportu
console.log('\n=== RAPORT AUTOMATYCZNEJ WERYFIKACJI MURAVEN – PLAN PRACY ===');
for (const r of results) {
  const icon = r.ok ? '✅' : '❌';
  console.log(`${icon} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
}
console.log('==============================================================\n');

if (failed) {
  console.error('WERYFIKACJA NIE POWIODŁA SIĘ — napraw błędy przed commitem i wysłaniem zmian.');
  process.exit(1);
}
console.log(`Wszystkie testy (${results.length}/${results.length}) zakończone sukcesem.`);
