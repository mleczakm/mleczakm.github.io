---
title: 'BezReszty: zbiórki bez prowizji, czyli jak potwierdzić przelew BLIK bez operatora płatności'
description: 'Otwarta aplikacja do zbiórek, w której pieniądze trafiają prosto na konto organizatora. Unikalny kod w tytule przelewu, podpis DKIM banku jako dowód wpłaty, Cloudflare Email Worker zamiast skrzynki i weryfikacja organizatora przez mObywatel.'
pubDate: 2026-11-29
tags: ['BLIK', 'Node.js', 'SQLite', 'Cloudflare', 'DKIM', 'Open source']
---

Wiele platform zbiórkowych pobiera prowizję od wpłat albo namawia wpłacającego do „napiwku dla platformy”. Przy zbiórce na leczenie czy na schronisko to boli. [BezReszty](https://bezreszty.org.pl) to otwarta aplikacja, w której **aplikacja nie pobiera żadnej prowizji**, bo w ogóle nie dotyka pieniędzy: wpłata idzie przelewem BLIK na telefon albo zwykłym przelewem bezpośrednio na rachunek organizatora. Aplikacja tylko rozpoznaje, że wpłata dotarła, i aktualizuje zbiórkę.

Kod jest publiczny w organizacji [PomagaSie](https://github.com/PomagaSie/BezReszty) i każdy może postawić własną instancję.

## Skąd ten mechanizm

To trzecie wcielenie pomysłu, który zaczął się w [Kiddo](/blog/kiddo-swoole-scheduler-coroutines/) i [Classy Cash](/blog/classycash-z-php-do-go/): zamiast integrować terminal płatniczy, prosimy o przelew na telefon BLIK z **unikalnym kodem w tytule**, a potem czytamy bankowe powiadomienie o uznaniu rachunku i dopasowujemy wpłatę po kodzie. Dla wpłacającego to zwykły przelew na telefon, znany z każdej aplikacji bankowej. Dla organizatora: zero opłat i pieniądze od razu na własnym koncie.

Dziś organizator potrzebuje rachunku w Alior Banku, telefonu zarejestrowanego do przelewów BLIK na ten rachunek i ustawienia bankowych powiadomień e-mail na indywidualny adres, który dostaje w aplikacji. Wpłacający nie potrzebuje żadnego konta.

## Dowodem wpłaty jest podpis banku

Najważniejsze pytanie w takim systemie brzmi: **skąd wiemy, że to prawdziwe powiadomienie z banku**, a nie mail spreparowany przez kogoś, kto chce „potwierdzić” nieistniejącą wpłatę?

BezReszty nie trzyma skrzynki pocztowej. Powiadomienia odbiera [Cloudflare Email Worker](https://developers.cloudflare.com/email-routing/email-workers/) na osobnej domenie, który przekazuje surową wiadomość do aplikacji podpisanym żądaniem (HMAC). Aplikacja jednak **nie ufa samemu Workerowi**:

1. sprawdza HMAC i znacznik czasu żądania;
2. niezależnie weryfikuje **kryptograficzny podpis DKIM banku** z listy dozwolonych domen. Podpis musi obejmować nadawcę, odbiorcę, temat i *całe* ciało wiadomości, a czas jest brany z podpisanego nagłówka;
3. porównuje rachunek, kwotę co do grosza i kod z oczekującą wpłatą **tego konkretnego organizatora**;
4. chroni przed ponownym zaksięgowaniem tej samej wiadomości.

Wiadomości, które nie przejdą któregoś kroku, trafiają do kwarantanny na godzinę, do wglądu operatora. Dlatego w instrukcji jest wytłuszczone ostrzeżenie: nie zmieniaj nagłówka `To` ani treści bankowego maila. Przekierowanie kopertowe jest w porządku, przepisywanie podpisanych nagłówków unieważnia dowód.

## Kody, które ludzie wpisują ręcznie

Pierwsza wersja miała długie referencje. W praktyce ludzie przepisują kod z ekranu do aplikacji bankowej, więc w listopadzie przeszedłem na **krótkie, losowe kody czteroznakowe** z tolerancyjnym dopasowaniem: dozwolony dodatkowy tekst w tytule, dowolna wielkość liter i spacje w środku kodu (`K 7M2`, `K7 M2`). Kod nie może za to przylegać do innych liter i cyfr, a szukany jest tylko wśród oczekujących wpłat danego organizatora, więc krótki kod nie oznacza ryzyka pomyłki między zbiórkami.

Wąskie dopasowanie to lekcja z Kiddo. Tam kod był szukany w całym tytule, łącznie z dopisywanym przez bank szablonem przelewu na telefon (`Od: <telefon> Do: <telefon>`), którego płacący nigdy nie wpisał, a cyfry numeru telefonu mogły przypadkiem zawierać inny, aktywny kod.

## Zaufanie do organizatora

Brak pośrednika oznacza, że cała odpowiedzialność za to, *komu* trafiają pieniądze, spoczywa na weryfikacji organizatora. BezReszty sprawdza osobno trzy rzeczy:

- **rachunek**: sumę kontrolną NRB, numer banku i działający alias powiadomień (testowy mail),
- **telefon BLIK**: czy numer jest przypisany do tego rachunku,
- **tożsamość**: operator dzwoni na zgłoszony numer, a organizator udostępnia dane przez **mObywatel** (kod QR albo kod do wpisania). Operator porównuje je w oficjalnym weryfikatorze, zapisuje wynik i podejmuje decyzję. Kod QR jest dekodowany w przeglądarce (jsQR).

To świadomie **nie jest automatyczne KYC** i nie gwarantuje celu zbiórki. System pilnuje etapów i wymusza ponowną weryfikację po zmianie telefonu lub rachunku, ale decyzję podejmuje człowiek. Każda zbiórka przechodzi też moderację przed publikacją.

## Mała, nudna technologia

Jeden kontener Node.js 24 z SQLite (`node:sqlite`), szablony renderowane po stronie serwera, hasła scrypt, wersjonowanie zasobów po hashu treści i push o nowych wpłatach. SPF, DKIM i DMARC (`p=quarantine`) dla domeny są zapisane jako kod i synchronizowane z Cloudflare. Wdrożenie idzie automatycznie po przejściu testów na `main`. Pierwszy commit powstał 28 października 2026, a 29 października aplikacja działała już pod własną domeną.

Testy obejmują właśnie te miejsca, w których pomyłka kosztuje najwięcej: izolację organizatorów, dokładne kwoty, duplikaty, prawdziwy DKIM oraz niepodpisane i podmienione wiadomości.

## Załóż zbiórkę albo postaw własną instancję

Jeśli masz rachunek w Alior Banku i dobrą sprawę, [załóż zbiórkę](https://bezreszty.org.pl). Jeśli chcesz prowadzić własną instancję, na przykład dla fundacji, [README](https://github.com/PomagaSie/BezReszty#uruchomienie-na-własnym-serwerze) opisuje uruchomienie na serwerze z Dockerem, łącznie z konfiguracją Workera dla powiadomień.

Na BezReszty działa też moja własna zbiórka: na [wydanie Szkatułki Bajek w Google Play](/blog/szkatulka-bajek/).
