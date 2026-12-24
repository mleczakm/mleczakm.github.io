---
title: 'Szkatułka Bajek: słuchowiska dla dzieci offline, bez reklam i bez YouTube'
description: 'Aplikacja na Androida, którą zrobiłem dla swoich dzieci: losowanie bajki ze szkatułki, wybór po nastroju, klucz snu i panel rodzica. Do tego katalog jako kontrakt, wyszukiwanie głosowe i semantyczne działające na telefonie oraz zamknięte testy w Google Play.'
pubDate: 2026-11-29
updatedDate: 2026-12-24
tags: ['Android', 'Kotlin', 'ONNX', 'Vosk', 'Offline-first', 'Zbiórka']
---

<blockquote class="success">

**Udało się! Zbiórka zakończyła się sukcesem.** Zebraliśmy 105 zł z planowanych 100 zł na konto deweloperskie Google Play. Dziękuję każdej osobie, która pomogła. [Podsumowanie zbiórki](https://bezreszty.org.pl/zbiorka/szkatulka-bajek-w-google-play)

</blockquote>

> **Trwają zamknięte testy w Google Play.** Aplikacja nie jest jeszcze dostępna dla wszystkich, ale możesz wypróbować ją z dzieckiem przed premierą. Potrzebujesz telefonu z Androidem i konta Google. **[Zostań testerem Szkatułki Bajek](/aplikacje/szkatulka-bajek/)**

Wieczorem moje dzieci słuchają bajek. Płyty się gubią i rysują, a YouTube ma swoje: reklamy, polecane filmy obok i autoodtwarzanie, które po bajce potrafi podsunąć coś zupełnie innego. Do tego ekran, który świeci w ciemnym pokoju. Chciałem, żeby zostały głosy, muzyka i miejsce na wyobraźnię.

[Szkatułka Bajek](/aplikacje/szkatulka-bajek/) to aplikacja na Androida, która to zastępuje. Rodzic raz pobiera bajki na telefon, a potem dziecko samo wybiera, czego chce słuchać: **bez reklam, bez polecanych filmów i bez internetu**. W bezpłatnej bibliotece jest dziś 55 sprawdzonych, klasycznych polskich słuchowisk.

## Dla dziecka: szkatułka zamiast listy

Dziecko nie musi umieć czytać. Na ekranie jest **szkatułka**: dotknięcie unosi wieczko, z wnętrza pada światło i wysuwa się okładka wylosowanej bajki. Pod szkatułką są buźki nastrojów: wesoły, śpiący, ciekawski, energia, przytulny. Wybór buźki losuje bajkę pasującą do nastroju, spokojną do snu albo żywą na energię, i nie powtarza w kółko tej samej.

Jest też półka ze wszystkimi okładkami i wyszukiwarka, która rozumie, jak szukają dzieci: „o smoku”, „ta z kotkiem”, z literówkami.

Odtwarzacz to okładka kręcąca się jak krążek pozytywki. Bajka gra przy zgaszonym ekranie i zablokowanym telefonie, wznawia się od miejsca przerwania, robi pauzę na czas rozmowy telefonicznej. **Klucz snu** to timer na 15, 30 albo 45 minut: pod koniec bajka łagodnie cichnie i się zatrzymuje, bez pytania i bez zapalania ekranu. Po bajce szkatułka powoli się zamyka, a jeśli nikt niczego nie dotknie, aplikacja po około minucie sama kończy pracę.

## Dla rodzica: kontrola bez kont

Za kłódką na ekranie głównym (otwiera ją proste działanie matematyczne) jest panel rodzica:

- **pobieranie** wszystkich albo wybranych bajek, z informacją, ile megabajtów dojdzie i ile jest wolnego miejsca; domyślnie tylko przez Wi-Fi, a każdy plik jest sprawdzany, zanim trafi do dziecka;
- **filtry wieku i „poziomu strachu”**: dziecko widzi i słyszy tylko to, na co rodzic pozwolił;
- **„Usuń i zablokuj”**: bajka znika z telefonu i z wyboru dziecka na stałe, także po aktualizacjach katalogu;
- zachowanie po końcu bajki: cisza albo od jednej do trzech kolejnych w tym samym nastroju.

Bez kont, logowania i analityki. Aplikacja nie zbiera niczego o dziecku, a internet jest potrzebny tylko do pobrania katalogu, wybranych bajek i modeli wyszukiwania.

## Jak to jest zbudowane

Projekt to trzy repozytoria, które spotykają się w jednym miejscu.

**Kontrakt katalogu.** Osobne repozytorium zawiera wyłącznie definicje formatów (JSON Schema 2020-12 dla katalogu, bajki i nastrojów), specyfikacje układu plików i algorytmu doboru bajek do nastroju oraz dane testowe. Fixtures są lustrem CDN: wystarczy je zaserwować `python3 -m http.server`, a aplikacja widzi prawdziwy katalog. Są scenariusze aktualizacji (zmieniona bajka z nowym `rev`, wycofana jako *tombstone*, nowa). Zmiany idą przez wersjonowanie semver, a zmiana łamiąca oznacza nową ścieżkę `/v2/`.

**Pipeline katalogu (Python).** Z nagrań i okładek buduje statyczny katalog: manifest, audio, okładki i wektory do wyszukiwania, gotowy do publikacji na Cloudflare R2 z możliwością cofnięcia wersji. Przy każdej bajce leży ręcznie przygotowany plik z metadanymi. Aplikacja nie zawiera żadnych nagrań, tylko pobiera katalog.

**Aplikacja (Kotlin).** Klasyczne widoki XML i rysowanie na Canvas, bez Compose. Główna wersja działa od Androida 6, osobny moduł nawet od Androida 5 na procesorach ARMv7, czyli także na starszych telefonach, które często zostają w domu jako „telefon do bajek”. Katalog i usługa odtwarzania są oddzielone od interfejsu, a zależności i lockfile są przypięte.

## Wyszukiwanie głosowe i semantyczne na telefonie

Bajki można znaleźć nie tylko po tytule. Dwie funkcje działają **w całości na urządzeniu**, a wpisane i wypowiedziane zapytania nigdzie nie są wysyłane:

- **szukanie głosem** na polskim modelu [Vosk](https://alphacephei.com/vosk/models) (ok. 50 MB). Rodzic pobiera je z listy bajek, osobno albo razem ze wszystkimi bajkami, i zgadza się na użycie mikrofonu. Usunięcie z listy wyłącza tę funkcję. Mikrofon włącza się wyłącznie po jawnym dotknięciu i nagrywa najwyżej kilkanaście sekund do pamięci;
- **szukanie po znaczeniu** przez wielojęzyczny model zdań (distiluse, kwantyzowany do int8) uruchamiany w ONNX Runtime (ok. 56 MB). Pobiera się samo na telefonach, które sobie z nim poradzą, domyślnie przez Wi-Fi. Wektory bajek liczy pipeline i dostarcza razem z katalogiem, telefon liczy tylko wektor zapytania.

Obie paczki pochodzą z tego samego serwera co bajki i mają w aplikacji zapisaną sumę SHA-256, więc podmieniony lub uszkodzony plik zostanie odrzucony. Paczka modelu znaczeń zawiera dodatkowo manifest z sumami SHA-256 i **złotymi przykładami**: tekstami z dokładnymi identyfikatorami tokenów i pełnymi wektorami. Instalacja uruchamia te przykłady na telefonie i wymaga zgodności wektorów z referencją (podobieństwo cosinusowe co najmniej 0,995). Bez tego drobna różnica w tokenizerze dawałaby wyniki, które *wyglądają* sensownie, ale są po cichu gorsze.

## Co dalej

Zbiórka na [BezReszty](/blog/bezreszty-zbiorki-bez-prowizji/), mojej otwartej aplikacji do zbiórek bez prowizji, pokryła jednorazową opłatę za konto deweloperskie. Szkatułka Bajek jest teraz w zamkniętych testach w Google Play, więc można ją zainstalować bez kombinowania z plikami APK.

**[Dołącz do testów Szkatułki Bajek →](/aplikacje/szkatulka-bajek/)**

Najbardziej pomagają uwagi od rodziców: co nie działa, co jest niejasne i czego brakuje. Możesz je wysłać przez [formularz na stronie aplikacji](/aplikacje/szkatulka-bajek/#kontakt). Potem przyjdzie czas na publikację dla wszystkich i stopniowe powiększanie biblioteki.
