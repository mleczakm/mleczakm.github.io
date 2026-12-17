---
title: 'Classy Cash: aplikacja dla skarbnika klasowego, przepisana z Symfony na Go w trzy dni'
description: 'Składki klasowe, wpłaty BLIK rozpoznawane z powiadomień banku i kasa, która się zgadza. Dlaczego z Symfony na Swoole i PostgreSQL przeszedłem na jeden plik binarny Go z SQLite, jak pilnowałem zgodności zachowania i co celowo zrobiłem inaczej.'
pubDate: 2026-11-29
tags: ['Go', 'SQLite', 'PHP', 'Symfony', 'BLIK', 'Open source']
---

Skarbnik klasowy to funkcja, której nikt nie chce. Trzeba zebrać od kilkunastu rodziców składkę na wycieczkę, potem na prezent, potem na teatr, pamiętać, kto zapłacił, kto zapłacił za mało, a kto przelał dwa razy, i na koniec rozliczyć się z kasy. Zwykle w arkuszu, na podstawie wyciągu z banku.

[Classy Cash](https://github.com/classy-cash/app) robi to za skarbnika. Rodzic widzi, ile ma do zapłaty, i płaci **bezpośrednio skarbnikowi** przelewem BLIK na telefon z kodem w tytule. Aplikacja rozpoznaje wpłatę z bankowego powiadomienia, rozlicza ją z odpowiednią składką i aktualizuje kasę. Nie przelewa ani nie przechowuje pieniędzy, nie potrzebuje też loginu do banku.

## Wersja pierwsza: Symfony na Swoole

Classy Cash powstał w maju 2025 razem z [Kiddo](/blog/kiddo-swoole-scheduler-coroutines/) i na tym samym stosie: Symfony uruchomione w Swoole, PostgreSQL, Twig i Live Components, import maili z banku przez IMAP w schedulerze. Działał, miał testy i pokrycie w CI, ale z czasem coraz wyraźniej było widać, że to stos dobrany do zupełnie innej skali:

- osobna baza PostgreSQL, kontener PHP ze Swoole i wszystkie problemy długo żyjących procesów, które opisałem przy Kiddo, dla aplikacji, z której korzysta jedna klasa;
- odpytywanie skrzynki IMAP (w produkcji wyłączone od 22 września 2026);
- wdrożenie, którego nie da się dać do ręki osobie nietechnicznej, a docelowo chciałem, żeby skarbnik mógł postawić *własną* instancję.

## Przepisanie: plan, a potem trzy dni

26 października 2026 spisałem plan, a 27 i 28 października powstała wersja w Go. Ostatni commit z kodem PHP to `22f832b`, a repozytorium z wersją PHP jest [zarchiwizowane](https://github.com/mleczakm/classy-cash).

Wynik to **jeden statyczny plik binarny Go z SQLite**, bez CGO i bez innych usług. Działa w 256 MB RAM, obraz Docker ma 36 MB. Oprócz serwera binarka ma polecenia operatorskie, np. `classycash config-check` do walidacji środowiska i `classycash backup out.db`, który robi spójną, zweryfikowaną kopię bazy. Około 9 200 linii kodu i 5 200 linii testów uruchamianych w CI z `go test -race`.

```
internal/store     persystencja i zasady księgowe (płatności, kasa, dopasowanie, import)
internal/web       handlery HTTP, szablony, CSS/JS (wbudowane w binarkę)
internal/bankmail  podpisany webhook z powiadomieniami banku
internal/{money,alior,matcher}  czysta logika domenowa przeniesiona z PHP
```

## Zgodność zachowania jako lista kontrolna

Przepisanie aplikacji, z której ktoś korzysta, to głównie pytanie: skąd wiem, że nowa wersja robi to samo? Odpowiedzią jest dokument [PARITY.md](https://github.com/classy-cash/app/blob/main/docs/PARITY.md): tabela, w której każdy obszar funkcjonalny ma wskazany plik źródłowy PHP, implementację w Go i **nazwy testów Go**, które to sprawdzają. Logowanie linkiem i hasłem, role, scalanie uczniów, kody płatności, częściowe wpłaty, nadpłaty, ręczne przypisanie przelewu, stany płatności, powiadomienia mailowe.

Najcenniejsze okazały się testy przeniesione razem z danymi: parser powiadomień Alior Banku i dopasowywanie kodów (łącznie z kodami rozbitymi spacją i myleniem `0` z `O`) są sprawdzane na **tych samych przykładach**, na których działała wersja PHP. Dopasowanie historyczne, czyli zgadywanie ucznia po wcześniejszych wpłatach od tego samego nadawcy, działa tylko wtedy, gdy kandydat jest jeden; przy niejednoznaczności odmawia i zostawia decyzję skarbnikowi.

## Co celowo zrobiłem inaczej

Porównanie z PHP pokazało też błędy, których nie chciałem przenosić. Każda różnica jest wypisana w dokumencie, a nie ukryta:

1. **Kasa jest liczona od nowa, a nie łatana.** Jeden wpływ na każdą opłaconą płatność (z datą faktycznej zapłaty i faktycznie otrzymaną kwotą), jeden wypływ na każdy wydatek, a „Suma w kasie” to po prostu saldo księgi. Wersja PHP liczyła kartę inaczej niż księgę, wliczała oczekujące płatności jako przychód i w pewnych sytuacjach mogła zaksięgować jedną należność kilka razy.
2. **Gotówka jest od razu zapłacona.** W PHP ręcznie wpisana gotówka tworzyła płatność „oczekującą”, która nigdy się nie kończyła.
3. **Data zapłaty to data zapłaty**, a nie data utworzenia płatności.
4. **Ochrona przed duplikatami poza identyfikatorem wiadomości.** Przelew z tego samego konta, od tego samego nadawcy, z tym samym tytułem i kwotą w ciągu 24 godzin trafia do przeglądu zamiast zostać po cichu dopasowany albo odrzucony.
5. **Kwarantanna zamiast utraty.** Nierozpoznane albo podejrzane powiadomienia są zapisywane i pokazywane skarbnikowi.

Doszło też to, czego brakowało w praktyce: dopisanie ucznia do trwającej zbiórki, poprawianie pomyłek, wycofanie ręcznego wpływu, raporty do druku z eksportem CSV oraz eksport i usunięcie danych osoby.

## Powiadomienia banku bez skrzynki

Zamiast IMAP Classy Cash dostaje powiadomienia przez **Cloudflare Email Routing i Email Worker**, który przekazuje wiadomość do aplikacji podpisanym webhookiem (HMAC-SHA256 ze znacznikiem czasu). Każda instalacja ma własny, losowy adres do powiadomień. Ten mechanizm przetestowałem wcześniej w sklepie Ceramiza i potem rozwinąłem w [BezReszty](/blog/bezreszty-zbiorki-bez-prowizji/), gdzie dodatkowo weryfikowany jest podpis DKIM banku.

## Wypróbuj

Demo z fikcyjnymi danymi działa pod [skarbiec.mleczki.pl](https://skarbiec.mleczki.pl) i jest resetowane co 15 minut. Kod jest na licencji MIT w organizacji [classy-cash](https://github.com/classy-cash). Jeśli jesteś skarbnikiem i chcesz własną instancję dla swojej klasy, [napisz do mnie](/#contact).
