---
title: 'Kiddo na Swoole: scheduler w pętli zdarzeń, coroutines i polowanie na wycieki pamięci'
description: 'Półtora roku z Symfony na Swoole w produkcyjnym systemie rezerwacji: od Timer::tick w konfiguratorze, przez coroutines, z-engine i io_uring, po własny bundle schedulera i wyciek, który kosztował 1,5 GiB RAM na 5000 żądań.'
pubDate: 2026-11-28
tags: ['PHP', 'Symfony', 'Swoole', 'Coroutines', 'Scheduler', 'Open source']
featured: true
---

[Kiddo](https://github.com/mleczakm/kiddo) to otwartoźródłowy system rezerwacji i obsługi warsztatów dla dzieci. Na produkcji działa jako [Warsztatownia Sensoryczna](https://warsztatowniasensoryczna.pl). Rodzice zapisują dzieci na zajęcia, kupują karnety i płacą przelewem BLIK na telefon, bez operatora płatności. Kiddo sam czyta powiadomienia bankowe ze skrzynki IMAP, dopasowuje wpłaty po kodzie płatności, wysyła przypomnienia i wygasza nieopłacone rezerwacje.

Od pierwszego commita aplikacja działa na **Symfony uruchomionym w serwerze Swoole**, a nie w klasycznym PHP-FPM. Ten wpis opisuje, co to oznaczało w praktyce: jak harmonogram zadań trafił do pętli zdarzeń serwera HTTP, co się stało po włączeniu coroutines, jakie poprawki trzeba było wysłać do bibliotek, dlaczego scheduler w końcu dostał własne repozytorium i jak zszedłem z pamięcią rosnącą bez końca do płaskiej linii.

Prawie wszystko poniżej da się sprawdzić w historii repozytoriów: [kiddo](https://github.com/mleczakm/kiddo), [mój fork swoole-bundle](https://github.com/mleczakm/swoole-bundle), [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler) i pull requestów w [symfony-swoole](https://github.com/symfony-swoole). Liczby pochodzą z opisów commitów i z pomiarów, które w nich zapisałem.

<figure class="figure figure-pair">
<div><img src="/assets/kiddo-workshops.webp" width="1200" height="653" loading="lazy" alt="Lista warsztatów w Kiddo: trzy karty z terminem, ceną i liczbą wolnych miejsc"><img src="/assets/kiddo-admin.webp" width="1200" height="668" loading="lazy" alt="Pulpit administratora Kiddo: statystyki rezerwacji, nadchodzące zajęcia i najbliższe rezerwacje"></div>
<figcaption>Kiddo na produkcji: publiczna lista warsztatów i panel administratora z rezerwacjami. Dane demonstracyjne, interfejs po polsku.</figcaption>
</figure>

## Dlaczego Swoole i swoole-bundle

W PHP-FPM każde żądanie zaczyna od zera: kernel Symfony, kontener, połączenie z bazą. W Swoole aplikacja startuje **raz**, a potem ten sam proces obsługuje kolejne żądania. Zyskujemy szybkość i możliwość robienia rzeczy, których FPM nie potrafi: timerów, zadań w tle, długo żyjących połączeń. Płacimy za to tym, że **stan przeżywa żądanie**. Wszystko, co jeden request zostawi w serwisie, zobaczy następny.

Integrację z Symfony zapewnia [swoole-bundle](https://github.com/symfony-swoole/swoole-bundle). Bundle uruchamia serwer HTTP, mapuje żądania na `HttpKernel`, ma task workery dla Messengera i opcjonalny tryb **coroutines**. W tym trybie jeden worker obsługuje wiele żądań naraz, przełączając się między nimi przy każdej operacji I/O.

Pierwsza konfiguracja Kiddo (maj 2025) była minimalna. Jeden serwer, task workery do wysyłki maili i coroutines wyłączone. Tak przetrwała ponad rok.

## Scheduler jako `Timer::tick` w konfiguratorze

Pierwszym zadaniem cyklicznym był import potwierdzeń przelewów z banku: regularnie sprawdzać skrzynkę IMAP, sparsować maile i dopasować wpłaty. Standardowa droga w Symfony to [Scheduler](https://symfony.com/doc/current/scheduler.html) plus osobny proces `messenger:consume scheduler_default`. Ten proces to w praktyce pętla z `sleep()`.

Nie chciałem drugiego długo żyjącego procesu obok serwera, który i tak ma pętlę zdarzeń i timery. W maju 2025 opisałem pomysł w [swoole-bundle#200](https://github.com/symfony-swoole/swoole-bundle/issues/200). Chodziło o przepisanie `Symfony\Component\Scheduler\Scheduler` tak, żeby nie blokował (bez `while` i `sleep`), i wywoływanie go z timera Swoole w konfiguratorze serwera.

Pierwsza wersja z [e6357e8](https://github.com/mleczakm/kiddo/commit/e6357e8f) miała kilkanaście linii:

```php
final class WithScheduler implements Configurator
{
    private int $tickId;

    public function __construct(private readonly Scheduler $scheduler) {}

    public function configure(Server $server): void
    {
        $this->tickId = Timer::tick(1000, function (): void {
            $this->scheduler->run();
        });

        $server->on('shutdown', fn () => Timer::clear($this->tickId));
    }
}
```

`Scheduler::run()` przechodził po `MessageGenerator`-ach wszystkich harmonogramów i wysyłał na szynę to, co akurat było należne. Emitował przy tym te same zdarzenia `PreRunEvent`, `PostRunEvent` i `FailureEvent` co oryginalny worker Symfony. Bez pętli i bez czekania: jedno przejście, powrót do pętli zdarzeń.

Długo to wystarczało. Kilka lekcji z tego okresu:

- **Reset serwisów po każdym ticku.** W lipcu 2025 dodałem wywołanie `ResetInterface::reset()` po każdym `run()` ([867d02a](https://github.com/mleczakm/kiddo/commit/867d02a5)), żeby serwisy nie przenosiły stanu między tickami. W maju 2026 z niego zrezygnowałem ([067ad7e](https://github.com/mleczakm/kiddo/commit/067ad7e3)): globalny reset wywoływany co sekundę z timera to zbyt tępe narzędzie w procesie, który jednocześnie obsługuje HTTP. Właściwe rozwiązanie, czyli reset tylko tego, czego dotknęła jednostka pracy, pojawiło się dopiero przy coroutines (o tym niżej).
- **Retry i failure transport dla zadań Swoole.** Task handler w swoole-bundle łapał i logował wyjątki z zadań, więc mechanizm ponowień Messengera nigdy nie dostawał porażki. Zgłosiłem to w [#205](https://github.com/symfony-swoole/swoole-bundle/issues/205), a poprawka w [#206](https://github.com/symfony-swoole/swoole-bundle/pull/206) przywróciła domyślne zachowanie Messengera.
- **`with()` zamiast `add()` gubił stan harmonogramu.** `Schedule::with()` w Symfony jest metodą *statyczną*. Wywołana na instancji (`new Schedule()->stateful($cache)->with(...)`) zwraca **nowy** obiekt, a `stateful()` i `processOnlyLastMissedRun()` po cichu przepadają. Poprawka to jedno słowo ([c02969e](https://github.com/mleczakm/kiddo/commit/c02969e6)) plus asercja w teście, że `getState()` nie jest `null`.
- **Ciężka praca nie powinna działać w ticku.** Zadania cykliczne są owinięte w `RedispatchMessage(..., 'async')` ([815b9b8](https://github.com/mleczakm/kiddo/commit/815b9b89)). Tick tylko stwierdza, że coś jest należne, a robotę wykonuje task worker.
- **Połączenie z bazą umiera po cichu.** Długo żyjący proces trzyma połączenie z PostgreSQL godzinami. Kolejne commity z czerwca i lipca 2026 to ewolucja `ConnectionEnsurer`: `SELECT 1` z ponowieniami i odrzuceniem wiszącej transakcji, wywoływany przed tickiem schedulera, przed wiadomościami Messengera i przed żądaniami. Po drodze był middleware Messengera, który ostatecznie usunąłem.

## Włączenie coroutines

W sierpniu 2026 przyszła pora na coroutines. Bez nich jeden worker obsługuje jedno żądanie naraz, więc wolne zapytanie albo powolny serwer SMTP blokuje wszystkich. Z nimi `PDO`, `curl`, `sleep` i gniazda są „hookowane”: zamiast blokować proces, oddają sterowanie innej coroutine.

Jest haczyk, który definiuje resztę tej historii. **Serwisy Symfony są współdzielone w kontenerze.** Gdy dwa żądania obsługiwane naraz w jednym procesie używają tego samego `EntityManager`, `TokenStorage` czy rejestru formularzy, dzielą też ich stan. swoole-bundle rozwiązuje to tak, że serwisy uznane za stanowe (tag `kernel.reset`, lista znanych serwisów, konfiguracja `stateful_services`) **podmienia na proxy**. Każde proxy deleguje do instancji z puli przypisanej do bieżącej coroutine. Po zakończeniu coroutine instancje wracają do puli i są resetowane.

Żeby zbudować proxy dla klasy `final`, bundle musi zdjąć z niej flagę `final`. Robi to przez [z-engine](https://github.com/symfony-swoole/z-engine), bibliotekę, która przez FFI modyfikuje struktury Zend Engine w trakcie działania. Tu zaczęły się kłopoty.

### z-engine i `class_alias()`

W środowisku dev wszystko działało, a produkcyjny build (`composer install --no-dev --optimize-autoloader`) wywracał się już na `cache:warmup`:

```
In ReflectionValue.php line 243:
  Class entry available only for the type IS_PTR or IS_INDIRECT
```

Przyczyna: `sentry/sentry-symfony` definiuje `TraceableCacheAdapter` przez `class_alias()` do jednej z trzech wersji zależnych od zainstalowanych `cache-contracts`. W tablicy klas Zend Engine alias ma typ `IS_ALIAS_PTR`. `ReflectionValue::getRawClass()` w z-engine akceptował tylko `IS_PTR` i `IS_INDIRECT`, choć sama klasa deklarowała stałą `IS_ALIAS_PTR` i nigdy jej nie sprawdzała. Ten sam błąd był już raz naprawiany, kiedy dodawano `IS_INDIRECT`.

Zgłosiłem to w [swoole-bundle#355](https://github.com/symfony-swoole/swoole-bundle/issues/355), bo z-engine ma wyłączone issues. Poprawkę z testem regresji wysłałem w [z-engine#5](https://github.com/symfony-swoole/z-engine/pull/5). Opiekun przeniósł ją ręcznie do wszystkich gałęzi PHP ([#6](https://github.com/symfony-swoole/z-engine/pull/6)–[#9](https://github.com/symfony-swoole/z-engine/pull/9)), więc mój PR został zamknięty, a poprawka trafiła do wydań. Do tego czasu Kiddo korzystał z forka przypiętego w `composer.json`.

### io_uring, którego nie ma

Kolejny build, kolejny crash, tym razem dopiero na produkcji. Swoole 6 używa w trybie coroutines **io_uring**, w tym operacji `futex_wait`/`futex_wakeup`, które wymagają jądra 6.7+. Produkcyjny host to kontener LXC na jądrze Proxmoksa 5.15. Domyślny profil seccomp Dockera blokuje te syscalle i proces pada. Własny profil seccomp je przepuszcza, ale wtedy Swoole sam zgłasza, że jądro jest za stare, i też pada. Udokumentowany powrót do epoll nie zadziałał w żadnym z tych przypadków ([333c56a](https://github.com/mleczakm/kiddo/commit/333c56af)).

Swoole nie pozwala wyłączyć io_uring w runtime, bo to decyzja z czasu kompilacji. Zostało skompilować rozszerzenie bez niego:

```dockerfile
# io_uring is unavailable inside the production LXC guest even on a new-enough
# host kernel. Compile Swoole without it so coroutine mode uses epoll instead.
ENV IPE_SWOOLE_WITHOUT_IOURING=1
```

Po drodze okazało się, że na Debianie `install-php-extensions` celowo buduje Swoole **bez natywnego cURL** (z powodu [swoole-src#5365](https://github.com/swoole/swoole-src/issues/5365)). Userlandowy zamiennik nie obsługuje `CURLOPT_HTTP_VERSION` ani `CURLOPT_SHARE`, których potrzebuje `CurlHttpClient` Symfony, więc logowanie (wysyłające maila z powiadomieniem) zwracało HTTP 500. Rozwiązanie to obraz na Alpine z `curl-native => enabled` ([a61dc04](https://github.com/mleczakm/kiddo/commit/a61dc043)).

### Testy też dostały rykoszetem

Po włączeniu coroutines wszystkie testy oparte na `WebTestCase` zaczęły się sypać (`Call to a member function hasParameter() on null` w `tearDown`). W trybie coroutines bundle podmienia serwis `kernel` na klon (`kernel_proxy`), który celowo współdzieli obiekty bundli z oryginałem. `KernelBrowser` restartuje ten klon między żądaniami, a jego pierwszy `shutdown()` zeruje kontener w bundlach współdzielonych z kernelem, którego pilnuje `KernelTestCase`. Rozwiązanie to wyłączyć coroutines w `when@test`, bo PHPUnit i tak nigdy nie działa w workerze Swoole ([d5520c3](https://github.com/mleczakm/kiddo/commit/d5520c3d)). Po tej zmianie 545 testów przechodziło bez błędów.

## Pamięć: 1 GB na jednym workerze

Kilka dni po włączeniu coroutines na produkcji RSS jednego workera przekroczył 1 GB i coroutines poszły z powrotem na off ([f21dce1](https://github.com/mleczakm/kiddo/commit/f21dce12)). Pierwsza diagnoza z osobnej gałęzi `memory-debug` znalazła dwie rzeczy ([ec8a557](https://github.com/mleczakm/kiddo/commit/ec8a557e)):

1. **Pule bez limitu.** Poza połączeniami Doctrine (`doctrine_processor_config.global_limit`) żadna pula serwisów stanowych nie miała górnej granicy. Domyślną granicą był `max_coroutines`, czyli 100 000 instancji *każdego* z kilkudziesięciu proxifikowanych serwisów. Po ustawieniu `max_concurrency` pamięć przy ~1000 żądaniach w 4 minuty trzymała się na 223–291 MiB.
2. **Klient HTTP poza zasięgiem proxifiera.** `http_client.transport` Symfony powstaje z fabryki, więc w czasie kompilacji kontenera jego klasa jest nieznana i proxifier go pomija. Wszystkie coroutines dzieliły jeden `CurlHttpClient` z natywnymi uchwytami curl, a Swoole poprawnie odmawiał równoczesnego użycia: `This cURL handle is currently executing in coroutine#N`. Gdy przypiąłem klasę jawnie w `services.yaml`, proxifier ją zobaczył i można ją było dodać do `stateful_services`.

To pomogło, ale nie do końca. Pamięć wciąż rosła powoli, około 40 MiB na godzinę, a w międzyczasie zaczęły się dziać rzeczy znacznie poważniejsze niż wolny wzrost RSS.

## Scheduler kontra coroutines

Tick schedulera okazał się najsłabszym punktem całej konstrukcji. Każdy problem poniżej został odtworzony lokalnie, zanim go naprawiłem.

### Tick, który zawisał na zawsze

Po 6–8 tickach coroutine timera wisiała w `executeQuery('SELECT 1')` i nigdy nie wracała. Bez błędu i bez współbieżności. Ślad prowadził do `LockRegistry` z Symfony Cache, czyli ochrony przed stampede opartej na puli ~20 blokad `flock()` na plikach vendora. `Checkpoint::save()` schedulera przepychał przez nią każdy tick (`beta=INF`). Test A/B: z `LockRegistry::setFiles([])` 370+ ticków przez 6 minut bez przerwy, bez tego zawieszenie w ciągu kilku sekund ([31de6a2](https://github.com/mleczakm/kiddo/commit/31de6a27)). Mechanizmu nie rozpracowałem do końca i zapisałem to w komentarzu wprost. Przy okazji powstał guard przed nakładaniem się ticków, bo `Timer::tick` odpala nową coroutine co sekundę niezależnie od tego, czy poprzednia skończyła.

### Nikt nie resetował serwisów ticka

Żądania HTTP i wiadomości Messengera zwalniają serwisy z puli przez `CoWrapper::defer()`, który rejestruje `Co::defer()` na koniec coroutine. Coroutine timera tworzy bezpośrednio Swoole, więc omijała oba te mechanizmy. Wszystko, czego dotknął `Scheduler::run()`, nigdy nie wracało do puli. Jedno wywołanie `$this->coWrapper->defer()` na początku ticka zamknęło tę lukę w sposób ogólny, bez ręcznego wybierania serwisów do resetu ([743aa5c](https://github.com/mleczakm/kiddo/commit/743aa5cc)).

### Wyjątek w ticku zabija proces

`Timer::tick` nie ma wywołującego, któremu mógłby przekazać wyjątek. Pod `ErrorHandler`-em Symfony i hookami Swoole nieobsłużony wyjątek staje się `Swoole\ExitException` i kończy **cały proces**. Test: zatrzymanie bazy danych dawało 7–9 restartów kontenera w 30 sekund, wyłącznie przez scheduler. Pomógł `catch (Throwable)` z logowaniem ([f060607](https://github.com/mleczakm/kiddo/commit/f0606077)). Przy okazji usunąłem dwa mechanizmy „restartuj workera przy błędzie”. Jeden z nich, przy chwilowej awarii IMAP, ścigał się z zarządzaniem procesami Swoole i doprowadził do 5,5 GB RSS, ~1030 osieroconych procesów i OOM-killa ([e8b19e9](https://github.com/mleczakm/kiddo/commit/e8b19e91)).

### Tick w procesie, w którym nie powinno go być

To najdziwniejszy błąd. Timer rejestrowany raz w procesie master podczas `Server::reload()` odpalał się **również w procesie managera**, i to bez coroutine (`Coroutine::getCid() === -1`). `CoWrapper::defer()` rzucał tam `Swoole\Error` w sposób, którego nie łapał nawet otaczający `try`, i manager padał. Pomogło dopiero sprawdzenie `getCid()` *przed* wywołaniem ([80cd903](https://github.com/mleczakm/kiddo/commit/80cd903a)).

Gorzej, że ten „tick-widmo” na produkcji odpalał się praktycznie przy każdym ticku. Cały harmonogram wykonywał się dwa razy w odstępie kilkuset mikrosekund, więc **każdy mail z powiadomieniem wychodził dwa razy**. Flaga `$running` chroniła tylko wewnątrz jednego procesu, więc doszedł semafor SysV widoczny dla obu procesów ([7457a99](https://github.com/mleczakm/kiddo/commit/7457a993)).

Semafor SysV nie zwalnia się, gdy wisi coroutine, która go trzyma. Kolejna wersja zawisła na 2,5 godziny z logiem `Failed to acquire the app-scheduler-tick lock` co sekundę, a `/health` przez cały ten czas zwracał OK. Doszły więc:

- **heartbeat**, czyli znacznik czasu ostatniego udanego ticka, i healthcheck, który przy ciszy dłuższej niż 90 sekund zwraca 503, a autoheal restartuje kontener ([f9f7aee](https://github.com/mleczakm/kiddo/commit/f9f7aeef));
- **watchdog** na `Timer::after`, który po 15 sekundach zwalnia blokadę wiszącego ticka. Zrezygnowałem z `Coroutine::cancel()`, bo pod Xdebugiem z coverage segfaultował CI przy zamykaniu procesu ([493ebf8](https://github.com/mleczakm/kiddo/commit/493ebf84), [da2cc8e](https://github.com/mleczakm/kiddo/commit/da2cc8e0)).

We wrześniu 2026 `WithScheduler` miał 232 linie, z czego większość stanowiły komentarze wyjaśniające, dlaczego każda linia jest potrzebna. Działał, ale był to stos łatek na objawy.

## Wyciek w samym swoole-bundle

Powolny wzrost pamięci wciąż był. Tym razem przyczyna siedziała w samym bundlu, w `Proxifier`.

Serwis stanowy z definicją `shared: false` (w Symfony domyślnie m.in. `router.default`, `translator.default` i każdy `cache.*.traceable`) dostawał pulę też ustawioną jako `shared: false`, z konfiguratorem `NonSharedSvcPoolConfigurator`. Konfigurator działał przy **każdym pobraniu** serwisu i dopisywał nowy `ServicePoolEntry` do `ServicePoolContainer::$poolEntries`. Ta tablica tylko rośnie. Każde żądanie zostawiało w pamięci na zawsze `DiServicePool`, `ServicePoolEntry`, `ChannelMutex`, `Swoole\Coroutine\Channel` i opakowaną instancję. `max_concurrency` nie pomagał, bo ogranicza liczbę instancji w puli, a nie liczbę pul.

Poprawka usuwa więcej kodu, niż dodaje:

```php
private function prepareServicePool(string $wrappedServiceId, Definition $serviceDef, Tags $serviceTags): Definition
{
    $svcPoolDef = new Definition(DiServicePool::class);
-   $svcPoolDef->setShared($serviceDef->isShared());
-
-   if (!$serviceDef->isShared()) {
-       $svcPoolDef->setConfigurator([new Reference(NonSharedSvcPoolConfigurator::class), 'configure']);
-   }
+   // The pool is always one instance per worker. BaseServicePool does its own
+   // per-coroutine assignment and freePool reuse, and newServiceInstance() fetches a
+   // fresh instance from the (non-shared) wrapped service.
+   $svcPoolDef->setShared(true);
```

Pula z natury istnieje raz na worker: sama przydziela instancje coroutines i sama pobiera nowe z wciąż niewspółdzielonego serwisu bazowego. Wystarczy, że jest współdzielona i rejestrowana statycznie, żeby co żądanie ją opróżniać.

Wynik w trybie prod: **142 → 1496 MiB po 5000 żądaniach przed poprawką, ~104 MiB po 12 000 żądaniach po niej** (punkt startowy 103 MiB). Najpierw przypiąłem forka ([3d5d260](https://github.com/mleczakm/kiddo/commit/3d5d2604)), a PR [swoole-bundle#400](https://github.com/symfony-swoole/swoole-bundle/pull/400) został zmergowany dzień później. Na produkcji worker HTTP ustabilizował się na ~180 MiB i trzyma tę wartość godzinami.

<figure class="figure">
<svg class="chart" viewBox="0 0 720 340" role="img" aria-label="Wykres słupkowy: przed poprawką pamięć rośnie ze 142 do 1496 MiB po 5000 żądań, po poprawce zostaje na około 104 MiB po 12 000 żądań."><title>Pamięć workera przed i po poprawce puli w Proxifier</title><text class="c-axis" x="60" y="22" text-anchor="end">MiB</text><line class="c-grid" x1="70" x2="700" y1="260.0" y2="260.0"/><text class="c-axis" x="60" y="264.0" text-anchor="end">0</text><line class="c-grid" x1="70" x2="700" y1="205.0" y2="205.0"/><text class="c-axis" x="60" y="209.0" text-anchor="end">400</text><line class="c-grid" x1="70" x2="700" y1="150.0" y2="150.0"/><text class="c-axis" x="60" y="154.0" text-anchor="end">800</text><line class="c-grid" x1="70" x2="700" y1="95.0" y2="95.0"/><text class="c-axis" x="60" y="99.0" text-anchor="end">1,200</text><line class="c-grid" x1="70" x2="700" y1="40.0" y2="40.0"/><text class="c-axis" x="60" y="44.0" text-anchor="end">1,600</text><rect class="c-start" x="150" y="240.5" width="70" height="19.5" rx="3"/><text class="c-val" x="185" y="232.5" text-anchor="middle">142</text><rect class="c-bad" x="240" y="54.3" width="70" height="205.7" rx="3"/><text class="c-val" x="275" y="46.3" text-anchor="middle">1,496</text><rect class="c-start" x="460" y="245.8" width="70" height="14.2" rx="3"/><text class="c-val" x="495" y="237.8" text-anchor="middle">103</text><rect class="c-good" x="550" y="245.7" width="70" height="14.3" rx="3"/><text class="c-val" x="585" y="237.7" text-anchor="middle">~104</text><text class="c-sub" x="185" y="278" text-anchor="middle">start</text><text class="c-sub" x="275" y="278" text-anchor="middle">po 5000 żądań</text><text class="c-sub" x="495" y="278" text-anchor="middle">start</text><text class="c-sub" x="585" y="278" text-anchor="middle">po 12 000 żądań</text><text class="c-group" x="225" y="306" text-anchor="middle">Przed poprawką</text><text class="c-group" x="535" y="306" text-anchor="middle">Po poprawce</text></svg>
<figcaption>Tryb prod, pamięć jednego workera. Źródło: pomiary z opisu commita i PR swoole-bundle#400.</figcaption>
</figure>

Dzięki temu mogłem wyłączyć `worker_max_request` ([d8a902e](https://github.com/mleczakm/kiddo/commit/d8a902e5)). Recykling workera po N żądaniach był tylko zabezpieczeniem przed rosnącym RSS. Przy `worker_count: 1` był też najczęstszym wyzwalaczem wyścigu `stop_async_worker(): ... No such process`, który czterokrotnie w ciągu jednego dnia zawiesił całą stronę. Bez recyklingu nie ma też tego wyścigu.

## Własne repozytorium: swoole-bundle-scheduler

W sierpniu zaproponowałem przeniesienie schedulera do samego swoole-bundle ([#369](https://github.com/symfony-swoole/swoole-bundle/pull/369)): opcjonalna konfiguracja, interfejs `Scheduler`, domyślna implementacja bez zależności od Doctrine i testy z prawdziwym serwerem. Ostatecznie zamknąłem ten PR i 3 września 2026 wydzieliłem kod do osobnego pakietu [mleczakm/swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler), z własnym cyklem wydań niezależnym od upstreamu. Kod wciąż szybko się zmieniał, a tak mogłem go wydawać i poprawiać od razu.

Wersja 0.1 była wiernym przeniesieniem tego, co działało w Kiddo: tick co sekundę, opcjonalny lock między procesami, watchdog, heartbeat w cache i hook `pre_run` na sprawdzenie połączenia. W Kiddo zostały `MainSchedule` z `#[AsSchedule('main')]` i adapter `SchedulerConnectionGuard`.

### 0.3: mniej kodu, mniej założeń

<figure class="figure">
<svg class="diagram" viewBox="0 0 760 500" role="img" aria-label="Diagram: w wersji 0.2 timer zarejestrowany w masterze przed fork() odpala tick także w managerze, a w 0.3 pętla startuje po forku wyłącznie w workerze numer 0."><title>0.2 · timer rejestrowany w masterze, przed fork() / 0.3 · pętla startuje po fork(), w workerze #0</title><defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="d-head" d="M0 0L10 5L0 10z"/></marker></defs><text class="d-h" x="20" y="28">0.2 · timer rejestrowany w masterze, przed fork()</text><rect class="d-box" x="20" y="62" width="150" height="56" rx="8"/><text class="d-t" x="95.0" y="86.0" text-anchor="middle">master</text><text class="d-s" x="95.0" y="104.0" text-anchor="middle">Timer::tick()</text><path class="d-arrow" d="M170 90 C235.0 90 235.0 66 293 66" marker-end="url(#ah)"/><path class="d-arrow" d="M170 90 C235.0 90 235.0 134 293 134" marker-end="url(#ah)"/><text class="d-s" x="238" y="94" text-anchor="middle">fork()</text><rect class="d-bad" x="300" y="40" width="170" height="52" rx="8"/><text class="d-t" x="385.0" y="71.0" text-anchor="middle">manager</text><rect class="d-box" x="300" y="110" width="170" height="52" rx="8"/><text class="d-t" x="385.0" y="141.0" text-anchor="middle">worker #0</text><path class="d-arrow d-red" d="M470 66 C495.0 66 495.0 66 513 66" marker-end="url(#ah)"/><path class="d-arrow" d="M470 136 C495.0 136 495.0 136 513 136" marker-end="url(#ah)"/><text class="d-bad-t" x="530" y="62">tick poza coroutine</text><text class="d-s" x="530" y="80">getCid() = -1</text><text class="d-ok-t" x="530" y="140">tick</text><text class="d-bad-t d-b" x="300" y="188">ten sam harmonogram dwa razy → podwójne maile</text><line class="c-grid" x1="20" x2="740" y1="214" y2="214"/><text class="d-h" x="20" y="244">0.3 · pętla startuje po fork(), w workerze #0</text><text class="d-s" x="20" y="482">Atomic PID w pamięci współdzielonej: tylko jeden właściciel przebiegu, także przy reloadzie</text><rect class="d-box" x="20" y="304" width="150" height="56" rx="8"/><text class="d-t" x="95.0" y="328.0" text-anchor="middle">master</text><text class="d-s" x="95.0" y="346.0" text-anchor="middle">bez timera</text><path class="d-arrow" d="M170 332 C235.0 332 235.0 290 293 290" marker-end="url(#ah)"/><path class="d-arrow" d="M170 332 C235.0 332 235.0 358 293 358" marker-end="url(#ah)"/><path class="d-arrow" d="M170 332 C235.0 332 235.0 426 293 426" marker-end="url(#ah)"/><rect class="d-mute" x="300" y="266" width="170" height="48" rx="8"/><text class="d-t" x="385.0" y="286.0" text-anchor="middle">manager</text><text class="d-s" x="385.0" y="304.0" text-anchor="middle">nie wykonuje kodu aplikacji</text><rect class="d-good" x="300" y="334" width="170" height="48" rx="8"/><text class="d-t" x="385.0" y="354.0" text-anchor="middle">worker #0</text><text class="d-s" x="385.0" y="372.0" text-anchor="middle">WorkerStartedEvent → pętla</text><rect class="d-mute" x="300" y="402" width="170" height="48" rx="8"/><text class="d-t" x="385.0" y="422.0" text-anchor="middle">worker #1…</text><text class="d-s" x="385.0" y="440.0" text-anchor="middle">bez pętli</text><text class="d-ok-t d-b" x="490" y="363">tick ✓</text></svg>
<figcaption>Skutki tej jednej decyzji: guard na getCid(), semafor SysV i podwójne maile znikają razem z przeniesieniem timera za fork.</figcaption>
</figure>

W listopadzie 2026 przepisałem bundle od nowa, zaczynając od pytania, *dlaczego* te wszystkie łatki były potrzebne. Do repozytorium dołączyłem laboratorium (`dev/kiddo/lab`), które uruchamia prawdziwy `MainSchedule` Kiddo na lokalnej bazie z przełącznikami wyłączającymi poszczególne zabezpieczenia. Wnioski:

- **Tick-widmo to skutek rejestrowania timera przed `fork()`.** Timer utworzony w masterze dziedziczy proces managera, co widać w [`manager.cc`](https://github.com/swoole/swoole-src/blob/v6.2.5/src/server/manager.cc) Swoole. Odtworzyłem to z taga v0.2.0. W 0.3 pętla startuje **po forku, w `WorkerStartedEvent` workera #0**. Manager w ogóle nie wykonuje kodu aplikacji, więc znikają guard `getCid()` i semafor SysV.
- **Sam worker #0 nie gwarantuje wyłączności.** Przy asynchronicznym reloadzie Swoole pozwala, żeby stary i nowy worker #0 działały jednocześnie. Własność przebiegu trzyma więc atomowy PID w pamięci współdzielonej (`Swoole\Atomic\Long`, zaalokowany przed forkiem), z odzyskiwaniem po martwym właścicielu przez `Process::kill($pid, 0)`.
- **`Timer::tick` co sekundę zamieniłem na łańcuch `Timer::after`.** Każde przejście samo planuje następne: na najbliższy termin z harmonogramu, ale nie później niż po `interval`. Przejścia z definicji się nie nakładają, a pozostała bezczynna część harmonogramu nie budzi procesu co sekundę. Po błędzie ponowienie odbywa się z wykładniczym backoffem: 1, 2, 4… sekundy.
- **Watchdog tylko raportuje.** Prototyp restartował scheduling, gdy wisząca coroutine wciąż korzystała z tych samych `MessageGenerator`-ów. To niebezpieczna współbieżność, nawet z limitem porzuconych przejść. Teraz watchdog loguje i czeka. Trwały zawis wykrywa healthcheck, a restart robi zewnętrzny supervisor. Sprawdziłem to w Kiddo: zapauzowana na 7 sekund baza, harmonogram co sekundę, watchdog 2 sekundy. Do przestoju weszło dokładnie jedno przejście, timeout zalogował się raz, a po odpauzowaniu scheduling wrócił do normy.
- **Heartbeat bez bazy danych.** Dwa znaczniki czasu w pamięci współdzielonej: ostatnie ukończone przejście i oczekiwany termin następnego. Healthcheck mierzy *spóźnienie względem oczekiwanego terminu*, a nie czas od ostatniego ticka, więc pętla śpiąca godzinę do następnego zadania nie jest „martwa”.
- **`LockRegistry` nie jest już modyfikowany globalnie**, a `CoWrapper::defer()` zostaje jako granica resetu każdego przejścia.

```php
private function arm(int $delayMs, bool $expect): void
{
    if ($expect) {
        $this->heartbeat->expect($this->clock->now()->modify(sprintf('+%d milliseconds', $delayMs)));
    }

    $this->timerId = Timer::after($delayMs, function (): void {
        // CoWrapper::defer() is fatal outside a coroutine - make sure of one rather than assume.
        if (Coroutine::getCid() === -1) {
            Coroutine::create($this->tick(...));

            return;
        }

        $this->tick();
    });
}
```

Jest jeden świadomy kompromis. Symfony nie udostępnia publicznego API do pobrania terminu następnego uruchomienia, więc adaptacyjne opóźnienie czyta prywatne pole `MessageGenerator::$waitUntil` przez związane domknięcie. Jest to opisane w dokumentacji jako ryzyko przy aktualizacjach. Jeśli pole zniknie, bundle wraca do sekundowego odpytywania.

Konfiguracja w Kiddo po migracji:

```yaml
swoole_bundle_scheduler:
    enabled: true
    interval: 60          # maximum idle sleep; due dates wake the loop earlier
    pre_run: 'App\Infrastructure\Doctrine\SchedulerConnectionGuard'
    watchdog:
        enabled: true
        timeout: '%env(int:SCHEDULER_TICK_TIMEOUT_SECONDS)%'
    health_check:
        enabled: true
        max_silence: '%env(int:HEALTHCHECK_SCHEDULER_MAX_SILENCE_SECONDS)%'
```

## Wrapping właściwych serwisów

Po poprawce puli i nowym schedulerze został problem, który nie zniknie żadną poprawką w bibliotece: **które serwisy muszą mieć osobną instancję na coroutine, a których nie wolno opakowywać.** Automatyczna detekcja po tagu `kernel.reset` łapie większość przypadków, ale nie wszystkie. Każdy przypadek, którego nie łapie, to inna klasa błędu.

Najgroźniejszy był wyciek *danych*, nie pamięci. `security.token_storage` w Symfony to `UsageTrackingTokenStorage`, który nie implementuje `ResetInterface`, więc detekcja bundla go pomijała. Dwa równoległe żądania w jednym workerze mogły odczytać token innego użytkownika. 19 sierpnia 2026 rezerwacja i płatność klientki utworzyły się na koncie innej, akurat aktywnej osoby ([d76051b](https://github.com/mleczakm/kiddo/commit/d76051bb)). Od tamtej pory lista `stateful_services` w Kiddo jest jawna i każdy wpis ma komentarz z uzasadnieniem:

```yaml
swoole:
  platform:
    coroutines:
      enabled: true
      stateful_services:
        - security.token_storage            # no ResetInterface -> missed by auto-detection
        - security.untracked_token_storage
        - form.registry                     # mutable resolution stack -> false "circular reference"
        - ux.twig_component.component_stack # concurrent renders popped each other's components
        - Sentry\SentryBundle\Tracing\HttpClient\TraceableHttpClient.inner
        - DirectoryTree\ImapEngine\MailboxInterface  # one IMAP stream per coroutine
      doctrine_processor_config:
        global_limit: 5
      max_concurrency: 25
```

Każda pozycja to osobna historia:

- **`form.registry`** trzyma stos rozwiązywanych typów. Współdzielony między coroutines dawał fałszywe błędy „circular reference” przy równoczesnym renderowaniu formularzy.
- **`ux.twig_component.component_stack`** nie ma tagu, więc za każdym poolowanym `ComponentRenderer` zostawała jedna wspólna instancja stosu. Od `symfony/ux-twig-component` 3.7 `reset()` czyści ten stos po każdym żądaniu, także pod renderami, które w innych coroutines czekały na bazę. Ich `pop()` zwracał `null` ([cec9db5](https://github.com/mleczakm/kiddo/commit/cec9db51)).
- **Mailbox IMAP** ma jeden mutowalny strumień. `reconnect()` w jednym imporcie zamykał strumień innego importu w trakcie pracy.
- **`doctrine_processor_config.global_limit: 5`** przy kilkunastu procesach i schedulerze co sekundę bez limitu wyczerpywał `max_connections` PostgreSQL w kilka sekund od startu.

Są też przypadki odwrotne, czyli serwisy, których **nie wolno** opakowywać:

- `WebProfilerBundle` taguje swoje rozszerzenie Twiga `kernel.reset`, więc bundle je proxifikował. Skompilowane szablony szukają rozszerzenia po prawdziwej klasie, więc każda strona w trybie debug kończyła się `Undefined array key ...WebProfilerExtension`. Rozwiązanie: compiler pass, który zdejmuje tag ([16f6411](https://github.com/mleczakm/kiddo/commit/16f64116)).
- Twig 3.30 wprowadził `BlockChain`, który odrzuca szablony spoza własnego `Environment`. swoole-bundle poolował zarówno `twig`, jak i `twig.form.engine`, a silnik formularzy trzymał proxy do `twig` zamiast `Environment` bieżącej coroutine. Każdy formularz kończył się błędem „A block chain cannot contain templates from different Twig environments”. Przejściowo w Kiddo działał `CoroutineAwareTwigRendererEngine` wiążący silnik z `Environment` bieżącej coroutine ([17b5c1a](https://github.com/mleczakm/kiddo/commit/17b5c1a1)). Gdy upstream zrobił to samo ([#419](https://github.com/symfony-swoole/swoole-bundle/pull/419)), lokalny kod zniknął.
- Reset `BacktraceDebugDataHolder` w ticku okazał się no-opem na produkcji, bo middleware debugowania Doctrine działa tylko przy `kernel.debug`. Usunięcie go pozwoliło też zdjąć wyjątek z poolingu ([e488c3a](https://github.com/mleczakm/kiddo/commit/e488c3a8)).

15 listopada 2026 Kiddo przeszedł z forka na upstreamowy **swoole-bundle 0.35.6** i Swoole 6.2.5 ([80f52c6](https://github.com/mleczakm/kiddo/commit/80f52c6c)). Wszystkie poprawki, które wcześniej żyły w forku, są już w wydaniach.

## Obserwowalność, bez której nic z tego by się nie udało

Prawie każdy z tych błędów miał wspólną cechę: **`/health` mówił, że wszystko jest w porządku**. Produkcyjny host LXC nie ma rozliczania pamięci w cgroup, więc `docker stats` pokazywał 0 B. Musiałem dorobić kilka rzeczy ([983d6e5](https://github.com/mleczakm/kiddo/commit/983d6e56), [1c8f9e5](https://github.com/mleczakm/kiddo/commit/1c8f9e5a)):

- sumowanie `VmRSS` po wszystkich procesach z przestrzeni PID kontenera, liczniki otwartych deskryptorów i statystyki gniazd TCP z `/proc/net/sockstat`;
- healthcheck `memory_usage` z progiem (domyślnie 1536 MiB) jako ostatnią linią obrony, zwracający 503, po czym autoheal restartuje kontener;
- próbkowanie tych samych liczb co 60 sekund do metryk Sentry, żeby powolny wyciek był szeregiem czasowym, a nie ostatnim odczytem;
- healthcheck liczby procesów, na wypadek osieroconych procesów;
- heartbeat schedulera opisany wyżej.

Dopiero z tymi danymi dało się odróżnić „pula rośnie, bo nie ma limitu” od „wyciek przy każdym żądaniu” od „proces wisi, a metryki stoją”.

## Oś czasu

| Kiedy | Co |
|---|---|
| maj 2025 | Kiddo startuje na swoole-bundle; scheduler jako `Timer::tick` w konfiguratorze ([#200](https://github.com/symfony-swoole/swoole-bundle/issues/200)) |
| sie 2025 | Retry/failure Messengera dla zadań Swoole ([#206](https://github.com/symfony-swoole/swoole-bundle/pull/206)) |
| maj–lip 2026 | `RedispatchMessage`, `with()` → `add()`, `ConnectionEnsurer` |
| 7–10 sie 2026 | Coroutines: z-engine i `class_alias()` ([z-engine#5](https://github.com/symfony-swoole/z-engine/pull/5)), io_uring, natywny cURL |
| 13 sie 2026 | 1 GB RSS → coroutines off → pule z limitem → coroutines on |
| 14–25 sie 2026 | Zawieszony tick, reset serwisów ticka, crash procesu, tick-widmo i podwójne maile |
| 19 sie 2026 | Wyciek tokenu bezpieczeństwa między użytkownikami → jawne `stateful_services` |
| 1–2 wrz 2026 | Heartbeat, watchdog; wyciek puli w `Proxifier` ([#400](https://github.com/symfony-swoole/swoole-bundle/pull/400)), koniec `worker_max_request` |
| 3 wrz 2026 | `swoole-bundle-scheduler` 0.1.0 |
| lis 2026 | Twig 3.30 i UX 3.7 pod coroutines; powrót na upstream 0.35.6; scheduler 0.3.0 |

## Czego się nauczyłem

1. **W long-running PHP każda granica jednostki pracy musi być jawna.** Żądanie HTTP, wiadomość, tick timera: jeśli coś tworzy coroutine poza standardową ścieżką, nikt za nas nie posprząta. Większość problemów z ticka schedulera sprowadzała się do tego, że był jedyną jednostką pracy bez granicy.
2. **Kod uruchamiany przed `fork()` żyje w każdym procesie.** Tick-widmo, podwójne maile, semafor SysV i guard `getCid()` miały jedno źródło: miejsce rejestracji timera. Przeniesienie go za fork usunęło całą klasę błędów razem z kodem, który je łatał.
3. **„Rośnie pamięć” to kilka różnych problemów.** Pula bez limitu, wyciek przy każdym żądaniu i wisząca coroutine trzymająca referencje wyglądają na wykresie RSS tak samo. Do ich rozróżnienia potrzebne są liczby: obiekty na żądanie, RSS po N żądaniach, liczba procesów.
4. **Automatyczna detekcja serwisów stanowych to punkt wyjścia, nie gwarancja.** Najdroższy błąd w tej historii, czyli wyciek tokenu użytkownika, nie zostawiał śladu w metrykach pamięci. Jawna lista `stateful_services` z uzasadnieniem przy każdej pozycji to dokumentacja, którą warto utrzymywać.
5. **Healthcheck, który zawsze odpowiada OK, jest gorszy niż brak healthchecku.** Każdy realny zawis przechodził obok `/health`, dopóki nie zaczął on mierzyć tego, co faktycznie się psuło.
6. **Poprawka w bibliotece wygrywa z obejściem w aplikacji.** Fork z jedną poprawką, test regresji i PR upstream kosztują więcej na początku, ale `ForceStatefulServicesSharedPass` czy `CoroutineAwareTwigRendererEngine` w Kiddo dziś już nie istnieją. Usunąłem je, gdy poprawki trafiły do wydań.

Swoole z Symfony da się uruchomić w produkcji i warto, jeśli potrzebujesz timerów, zadań w tle i współbieżności bez osobnej infrastruktury. Trzeba tylko przyjąć, że cała aplikacja staje się programem długo żyjącym, ze wszystkimi tego konsekwencjami.
