---
trigger: always_on
---

# Automatyczne sprawdzanie funkcjonalności po każdym wdrożeniu (Zawsze aktywne)

Zawsze po wprowadzeniu zmian lub wdrożeniu nowej funkcjonalności w projekcie **Muraven – Plan pracy** (`MuravenPlanPracy`):
1. Uruchom automatyczny skrypt weryfikacji:
   `node scripts/verify-app.js` (lub `node "MuravenPlanPracy/scripts/verify-app.js"` z katalogu nadrzędnego).
2. Jeśli wprowadzono nową funkcję lub moduł, dopisz odpowiadający jej test do `scripts/verify-app.js`, aby był sprawdzany automatycznie przy każdym kolejnym wdrożeniu.
3. Nie commituj ani nie wypychaj zmian na GitHub, dopóki wszystkie sprawdzenia nie zakończą się statusem `✅`.
4. W odpowiedzi podsumowującej wdrożenie zawsze przedstaw użytkownikowi krótką listę zweryfikowanych i działających funkcjonalności.
