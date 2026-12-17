---
title: 'Party Queue: imprezowy jukebox na Androida, który zrobiłem na swoje 35. urodziny'
description: 'Jeden telefon gra muzykę, a goście dorzucają piosenki ze swoich telefonów przez stronę w sieci lokalnej, bez kont i aplikacji. Kotlin, Compose, Ktor i GeckoView z uBlock Origin, napisane w sześć dni.'
pubDate: 2026-11-29
tags: ['Android', 'Kotlin', 'Ktor', 'GeckoView', 'Open source']
---

Na swoje 35. urodziny chciałem jednej rzeczy: żeby muzyką nie rządził ten, kto akurat trzyma telefon podpięty do głośnika. Każdy miał podejść, dorzucić swoją piosenkę i zobaczyć, kiedy zagra. Bez zakładania kont, bez instalowania aplikacji przez gości, bez reklam wciskających się między utwory w najlepszym momencie wieczoru.

Gotowego rozwiązania, które spełniało wszystkie te warunki naraz, nie znalazłem, więc w sześć dni (7–12 października 2026) powstało [Party Queue](https://github.com/party-queue/party-queue).

## Jak to wygląda na imprezie

- **Telefon gospodarza** jest podpięty do głośnika i gra muzykę z YouTube, także przy zgaszonym ekranie.
- **Goście** skanują kod QR z zakładki *Zaproś* i otwierają w przeglądarce stronę serwowaną przez telefon w sieci lokalnej. Podają imię, szukają piosenki i ją proponują.
- **Gospodarz** zatwierdza propozycję: jako następną albo na koniec kolejki. Może też zrobić z dowolnego gościa **współgospodarza**, który prowadzi imprezę z laptopa: skróty klawiszowe, przeciąganie, głośność, wszystko to, co gospodarz.
- Kolejkę można zasilić **publiczną playlistą** albo wyszukiwaniem w aplikacji. Gesty: dotknięcie przenosi utwór na górę, przesunięcie w prawo gra od razu, w lewo usuwa, przytrzymanie pozwala przeciągnąć.

Kolejka żyje tylko w aplikacji. Nic nie jest zapisywane z powrotem w YouTube i nie trzeba się logować na konto Google.

## Z czego się składa

| Element | Technologia |
| --- | --- |
| Logika kolejki, propozycji, gości i ról | `PartyController.kt` (Kotlin) |
| Interfejs gospodarza | Jetpack Compose |
| Serwer dla gości | Ktor (silnik CIO), HTTP + WebSocket na porcie 8080 |
| Odtwarzacz | GeckoView (silnik Firefoksa) z wbudowanym uBlock Origin |
| Wyszukiwanie i playlisty | parsowanie publicznych stron YouTube, bez klucza API |
| Praca w tle | usługa z wake lockiem, Wi-Fi lockiem i powiadomieniem |

Strona gości to zwykły plik HTML w assetach aplikacji. Zmiany kolejki rozchodzą się do wszystkich przez WebSocket, więc każdy widzi na żywo, co gra i co będzie dalej.

## Najciekawsze problemy

**Natychmiastowa zmiana utworu.** Odtwarzacz z blokowaniem reklam ma swoją cenę: YouTube każe takim użytkownikom czekać kilka do kilkunastu sekund na start filmu. Na imprezie to wieczność. Rozwiązanie: **dwie ukryte strony odtwarzacza, które zmieniają się rolami**. Gdy jedna gra, druga ma już załadowany następny utwór (zapauzowany i wyciszony), więc przejście jest natychmiastowe, a przy ręcznym pominięciu utwory przenikają się.

**Mobilny YouTube nie ładuje niczego, dopóki nie wciśniesz „play”.** Mostek między aplikacją a stroną to mały dodatek do przeglądarki, który naciska przycisk odtwarzania za użytkownika, odrzuca baner cookies („odrzuć wszystkie”) i raportuje stan odtwarzania z powrotem do Kotlina. Samo ustawienie preferencji Gecko nie wystarczało, żeby pozwolić na autoplay; trzeba było to zrobić przez `PermissionDelegate` sesji.

**`Application.onCreate` uruchamia się wielokrotnie.** GeckoView ma własne procesy potomne i każdy z nich startuje klasę aplikacji Androida. Runtime Gecko może utworzyć tylko proces główny, inaczej aplikacja wywraca się w trudny do zrozumienia sposób.

**Dodatki trzeba wersjonować.** GeckoView trzyma kopię rozpakowanego dodatku i nie zauważy zmian w skryptach, jeśli nie podbije się wersji w `manifest.json`. uBlock Origin i dodatek do odtwarzania w tle są pobierane przy pierwszym buildzie ze sprawdzeniem sum kontrolnych z pliku `addons.lock`.

**Muzyka zacinała się, gdy strona odtwarzacza była mała albo ukryta.** YouTube pauzował film, który uznał za niewidoczny, a mostek co sekundę go wznawiał. Teraz strona odtwarzacza nie może zapauzować się sama (aplikacja nadal może), a mostek działa wyłącznie na głównym elemencie wideo strony.

## Bezpieczeństwo w salonie

Serwer dla gości nie ma TLS, bo działa w sieci lokalnej, do której i tak wpuszczasz gości. Każdy, kto otworzy stronę i poda imię, dostaje losowy token gościa. Gospodarz może zamknąć dołączanie i zawsze zatwierdza każdą propozycję, więc najgorsze, co może zrobić złośliwy gość, to zaproponować coś, czego nikt nie zatwierdzi. Jeśli router izoluje urządzenia w sieci Wi-Fi, wystarczy hotspot z telefonu gospodarza.

## Uczciwie o ograniczeniach

Odtwarzanie YouTube bez reklam w osadzonej przeglądarce może być sprzeczne z warunkami korzystania z YouTube. Piszę to wprost w README i tu też. Aplikacja jest na licencji AGPL-3.0, wymaga Androida 10 lub nowszego na arm64, a APK ma około 225 MB, bo zawiera cały silnik przeglądarki. Brakuje jeszcze sterowania z ekranu blokady (MediaSession).

## Po pierwszych wersjach

W kolejnych dniach doszły strona projektu z instrukcją instalacji krok po kroku, kody QR i automatyczne wydania podpisywane w CI tym samym kluczem co lokalnie, żeby aktualizacja instalowała się na poprzednią wersję.

Party Queue jest i zostanie **całkowicie darmowe**: bez reklam, płatnych funkcji i kont. APK pobierzesz ze [strony projektu](https://party-queue.github.io/pl/) albo z [wydań na GitHubie](https://github.com/party-queue/party-queue/releases/latest).
