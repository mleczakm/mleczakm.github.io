---
title: 'SprintSpaces: projekty i zgłoszenia w jednej aplikacji, z demem stawianym na kliknięcie'
description: 'Jak z helpdesku dla jednej firmy powstało narzędzie w stylu Jiry: Go i SQLite, procesy jako dane, poufność egzekwowana w jednym miejscu, wyszukiwanie kompilowane do SQL oraz izolowane demo dla każdego odwiedzającego.'
pubDate: 2026-11-29
tags: ['Go', 'SQLite', 'Microsoft 365', 'MCP', 'Docker', 'Produkt']
---

[SprintSpaces](https://sprintspaces.github.io/) to aplikacja do prowadzenia projektów i obsługi zgłoszeń: tablice Kanban i sprinty, etapy projektów, oś czasu, kalendarz, ewidencja czasu pracy, dokumenty zespołu i zgłoszenia tworzone z e-maili. Wyglądem i sposobem pracy celowo przypomina Jirę, bo właśnie z Jiry albo z arkuszy przychodzą zespoły, które jej potrzebują.

Zaczęło się od konkretnego zlecenia w październiku 2026: wewnętrzny helpdesk dla firmy pracującej na Microsoft 365. Logowanie przez konto firmowe, zgłoszenia z poczty, akceptacje przełożonych i sprawy, których nie może zobaczyć nikt poza zgłaszającym i akceptującym. W miesiąc powstało około 290 commitów i aplikacja, która okazała się na tyle ogólna, że zrobiłem z niej produkt.

## Jeden plik binarny i SQLite

Backend to Go z SQLite, interfejs po polsku i angielsku, renderowany po stronie serwera, z odrobiną JavaScriptu tam, gdzie poprawia wygodę (przeciąganie kart, edycja w miejscu). Bez osobnej bazy, kolejki ani cache. Dla zespołu kilkudziesięciu osób to w zupełności wystarcza, a wdrożenie i backup sprowadzają się do jednego kontenera i jednego pliku bazy.

Logowanie obsługuje Microsoft Entra, Google, Okta albo zwykłe hasło. Poczta działa w obie strony: wiadomości do skrzynki Microsoft 365 tworzą zgłoszenia (przez Microsoft Graph), a odpowiedzi dołączają do rozmowy. Powiadomienia i raporty mogą wychodzić też przez zwykły SMTP.

## Procesy są danymi, nie kodem

Najważniejsza decyzja architektoniczna: **przestrzeń (projekt, kolejka zgłoszeń) to dane**. Typy spraw, statusy, dozwolone przejścia, wymagane pola, akceptacje, reguły poczty i widoczność konfiguruje się per przestrzeń. Dwie pierwsze przestrzenie u pierwszego klienta, wsparcie techniczne i sprawy poufne, powstały z szablonów. W kodzie nie ma żadnego `if` „dla wsparcia” ani „dla spraw poufnych”.

Definicja przepływu pracy jest jednocześnie tym, co **egzekwuje** zmiany statusu, i tym, z czego rysowany jest diagram procesu. Nie da się więc doprowadzić do sytuacji, w której dokumentacja procesu mówi co innego niż aplikacja. Tablica Kanban pokazuje na karcie tylko te przejścia, które użytkownik faktycznie może wykonać, ale i tak każde przeniesienie przechodzi przez tę samą funkcję po stronie serwera co zmiana statusu na stronie zgłoszenia.

## Poufność w jednym miejscu

Sprawa poufna jest widoczna wyłącznie dla zgłaszającego i jawnie wskazanego akceptującego. **Rola wsparcia ani administratora nie daje obejścia**: ani w listach, ani w wyszukiwarce, statystykach, plikach, scalaniu zgłoszeń, odbiorcach maili czy diagnostyce.

Taką regułę łatwo złamać przy pierwszej nowej funkcji, dlatego uprawnienia sprawdza jedno miejsce: funkcja `CanView` i jej odpowiednik w SQL, używany we wszystkich zapytaniach o listy. Test pilnuje, żeby obie wersje dawały ten sam wynik. Konsekwencje widać w detalach:

- licznik podzadań epiku liczy tylko te, które widz może otworzyć, więc poufne dziecko „nie istnieje” nawet w sumie;
- wykrywanie pętli blokad sprawdza wyłącznie powiązania widoczne dla użytkownika, żeby komunikat błędu nie zdradzał ukrytej ścieżki;
- warunek „nie zamykaj, dopóki blokujące zgłoszenie jest otwarte” bierze pod uwagę tylko blokady, które widzi wykonujący.

## Wyszukiwanie jak w Jirze, ale bez SQL injection

Nawigator zgłoszeń ma tryb zaawansowany z małym językiem zapytań wzorowanym na JQL:

```
status in (open) AND assignee = currentUser() AND updated > -7d ORDER BY updated DESC
```

Zapytanie jest parsowane i kompilowane do **parametryzowanego SQL na białej liście kolumn**, a wynik jest *zawsze* łączony z regułą widoczności. `OR` ani `NOT` nie są w stanie jej ominąć, bo reguła nie jest częścią drzewa, które użytkownik może zmodyfikować, tylko osobnym warunkiem dokładanym na zewnątrz. Zapisane filtry można przypiąć do menu i udostępnić zespołowi.

## Agenci AI przez MCP

SprintSpaces wystawia też serwer [MCP](https://modelcontextprotocol.io/). Asystent AI może wyszukać zgłoszenia, przeczytać szczegóły, powiązać sprawy czy zapytać „co czeka na moją decyzję?”, ale zawsze z uprawnieniami użytkownika, który go podłączył. Te same reguły poufności obowiązują w MCP, REST i interfejsie WWW. Treść od ludzi (opisy, pola własne) jest w odpowiedziach MCP oznaczona jako treść, a nie instrukcje, żeby agent nie dał się nią sterować.

## Demo na kliknięcie

Zrzuty ekranu słabo sprzedają narzędzie do pracy, więc na stronie produktu jest przycisk **„Uruchom darmowe demo”**. Bez rejestracji i bez karty: po około pół minuty dostajesz adres HTTPS, login i hasło do **własnej, odizolowanej kopii aplikacji** z fikcyjnymi danymi. Po 15 minutach bezczynności instancja i jej dane są usuwane.

Za tym przyciskiem stoi osobne repozytorium z orkiestracją, które jest ciekawsze, niż się wydaje:

- **Pula z twardym limitem w schemacie bazy.** Jedno miejsce decyduje, czy może powstać kolejne demo; publicznie działają najwyżej trzy naraz, a schemat nie pozwoli na więcej niż dziesięć, cokolwiek powie konfiguracja.
- **Rozdzielone uprawnienia.** Publiczna bramka nie ma żadnych praw do hosta i przekazuje ograniczone żądania przez prywatne gniazdo Unix. Kontroler ma prawa do Dockera, ale nie nasłuchuje publicznie.
- **Dzierżawa i fencing.** Jedno demo obsługuje dokładnie jeden worker; zabezpieczone są nie tylko rekordy, ale i efekty zewnętrzne (kontenery, sieci, trasy). Osobny proces sprząta to, co zostało po awariach.
- **Porty nigdy nie są używane ponownie.** Adres demo, które wygasło, nie może kiedyś zaprowadzić innego odwiedzającego do cudzej instancji.
- **Bezczynność mierzona po zalogowanych żądaniach**, odczytywanych z logów kontenera, a nie po tym, czy karta przeglądarki jest otwarta.

Każde demo to ten sam niezmienny obraz aplikacji, którego używają firmy, skonfigurowany danymi. Jeśli demo działa, działa też produkcja.

## Dla kogo

Dla zespołów projektowych, wsparcia IT, operacji i administracji, które dziś prowadzą pracę w arkuszach i mailach albo płacą za Jirę więcej, niż z niej korzystają. [Uruchom demo](https://sprintspaces.github.io/) albo [napisz do mnie](/#contact) w sprawie pilotażu w zespole, łącznie z migracją danych z arkuszy.
