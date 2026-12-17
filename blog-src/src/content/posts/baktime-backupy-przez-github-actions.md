---
title: 'baktime: backupy baz i plików, w których repozytorium GitHub jest całą aplikacją'
description: 'Szyfrowane, przyrostowe kopie PostgreSQL, MySQL i plików uruchamiane przez GitHub Actions i restic. Bez serwera do backupów, z celami w sekretach, harmonogramem w Cloudflare Workerze i dwoma błędami, które wyszły dopiero na produkcji.'
pubDate: 2026-11-29
tags: ['Backup', 'GitHub Actions', 'restic', 'Cloudflare', 'TypeScript', 'Open source']
---

Mam kilka małych serwerów i kilka baz danych: Kiddo, sklepy, wypożyczalnię, aplikacje dla znajomych. Każda z nich potrzebuje kopii zapasowych. Każde gotowe rozwiązanie, które oglądałem, zakładało jednak *jeszcze jeden serwer*: maszynę z cronem, agentem albo panelem, którą też trzeba utrzymywać, aktualizować i… backupować.

[baktime](https://github.com/baktime/baktime) odwraca tę zależność. **Prywatne repozytorium GitHub jest całą aplikacją**: konfiguracja to sekrety, zadania to workflowy GitHub Actions, historia to pliki YAML w gicie, a dane lądują w magazynie S3-kompatybilnym (np. Cloudflare R2) zaszyfrowane przez [restic](https://restic.net/). Pomysł podejrzałem w [upptime](https://github.com/upptime/upptime), który w ten sam sposób robi monitoring dostępności.

## Co robi

- **Pliki** z dowolnego hosta Linux dostępnego przez SSH (Alpine albo glibc, bez roota), łącznie ze spójnymi kopiami działających baz SQLite.
- **PostgreSQL i MySQL**, bezpośrednio albo przez tunel SSH przez jump host.
- **Harmonogram per cel** jako zwykłe wyrażenie cron w UTC.
- **Retencja**, np. 14 dziennych, 8 tygodniowych i 12 miesięcznych snapshotów, egzekwowana codziennie.
- **Strona statusu** (zdrowy / spóźniony / błąd / nigdy nieuruchomiony) i **powiadomienia** na Discord, Slack, Telegram albo własny webhook, plus cotygodniowy raport.
- **Odtwarzanie**: snapshot bazy wprost do działającej bazy (po wcześniejszym zrobieniu kopii bezpieczeństwa) albo snapshot plików do katalogu tymczasowego na hoście.

Szablon jest darmowy. Koszt to minuty Actions w prywatnym repozytorium, miejsce w R2 i ewentualnie Cloudflare Workers, w praktyce dla małych instalacji mieści się w darmowych limitach.

## Jak to działa

```
GitHub secrets        jeden sekret BAKTIME_TARGET_<NAZWA> (JSON) na cel + sekrety kluczy SSH / haseł
  │
  ├─ sync-cloudflare-schedule.yml   co 15 min: kopiuje nazwę i harmonogram każdego celu do Cloudflare KV
  │
Cloudflare Worker                   co 5 min: sprawdza, które cele są należne, i odpala backup.yml tylko dla nich
  │
  └─ backup.yml                     czyta cel z sekretów, robi kopię, commituje history/<cel>.yml
       ├─ pliki:  SSH na host, instalacja restic ze sprawdzeniem sumy, `restic backup` na hoście
       └─ baza:   mysqldump / pg_dump na runnerze, strumieniowo do `restic backup --stdin`
```

Kilka decyzji projektowych, które okazały się najważniejsze:

**Cele żyją w sekretach, nie w gicie.** Lista hostów i baz, które backupuję, sama w sobie jest wrażliwa. Commitowany plik `.baktimerc.yml` ma tylko ustawienia instancji. Dodanie celu to dodanie sekretu `BAKTIME_TARGET_SHOP`, bez commita. Sekrety pomocnicze (klucze SSH, hasła) mogą mieć ten sam prefiks: odróżniam je od celów po *kształcie* (nie są poprawnym JSON-em celu), a nie po nazwie. Niepoprawny JSON celu jest raportowany jako błąd, a nie pomijany po cichu, bo „cel po cichu pominięty” to w praktyce „backupy po cichu przestały się robić”.

**Dane plikowe nigdy nie przechodzą przez GitHub.** restic działa na backupowanym hoście i rozmawia z magazynem bezpośrednio. Duże drzewa plików są więc szybkie i przyrostowe, a runner tylko zleca robotę przez SSH. Binarkę restic instaluję na hoście sam, ze sprawdzeniem SHA-256.

**Zrzuty baz nigdy nie trafiają na dysk.** `pg_dump` albo `mysqldump` jest podpięty strumieniowo do `restic backup --stdin`. Działa to też z zarządzanymi bazami, na których nic nie można zainstalować.

**Worker istnieje tylko po to, żeby czas się zgadzał.** Wbudowany w GitHub Actions trigger `schedule:` bywa opóźniany albo pomijany pod obciążeniem. Mały, bezstanowy Worker co 5 minut sprawdza harmonogramy w KV i wywołuje `repository_dispatch` dokładnie dla należnych celów. Wystąpienie oznacza jako wykonane dopiero wtedy, gdy dispatch się powiódł.

## Dwa błędy, które znalazła dopiero produkcja

Cały pierwszy etap powstał w jeden dzień (8 sierpnia 2026), a następnego dnia uruchomiłem go na prawdziwych bazach w moim prywatnym repozytorium z instancją. Od razu wyszły dwa błędy, których testy nie łapały ([805f845](https://github.com/baktime/baktime/commit/805f845)):

1. **Brak `HOME` w środowisku restic.** `execFile` i `spawn` w Node.js, gdy dostaną opcję `env`, *zastępują* całe środowisko, a nie je rozszerzają. restic nie miał więc `HOME` ani `XDG_CACHE_HOME` i padał z „unable to locate cache directory”. Zdradliwe było to, że `restic snapshots` i `init` działały bez cache; wymaga go dopiero samo `backup`.
2. **Proces, który nie umierał.** Gdy konsument (restic) padał szybko na powyższym błędzie, producent (`pg_dump`) wciąż działał. Otwarty uchwyt procesu potomnego trzymał przy życiu cały proces Node, mimo ustawionego `process.exitCode`, więc job w Actions wisiał, aż go ręcznie anulowałem. Teraz `spawnPipeline` zabija producenta, gdy konsument kończy pierwszy, a test regresji odtwarza dokładnie ten wzorzec.

Kolejne lekcje przyszły w podobny sposób:

- **GitHub Pages w prywatnym repozytorium wymaga płatnego planu.** Strona statusu jest więc serwowana przez tego samego Workera z KV i dodatkowo zapisywana jako artefakt builda.
- **`restic stats --mode raw-data` nie zwraca `total_file_count`.** Parser wymagał tego pola, więc cotygodniowe podsumowanie padało przy każdym prawdziwym uruchomieniu. Usunąłem pole zamiast podstawiać wartość domyślną, która byłaby po prostu nieprawdziwa.
- **Retencja musi grupować po tagu.** Domyślne grupowanie restic po hoście i ścieżkach nigdy nie usunęłoby snapshotów baz, bo nazwa pliku `--stdin` i nazwa hosta runnera są inne przy każdym uruchomieniu. `prune.yml` robi więc `restic forget --tag <cel> --group-by tags`.

## Odtwarzanie, czyli po co to wszystko

Backup, którego nie da się odtworzyć, jest tylko kosztem. Pierwszą ścieżkę przywracania napisałem, gdy musiałem przenieść dane z jednej bazy MySQL do drugiej. Workflow `restore.yml` znajduje najnowszy snapshot celu, robi z niego `restic dump` i strumieniuje prosto do `mysql`/`psql`, symetrycznie do ścieżki backupu z zamienionymi rolami producenta i konsumenta.

Ponieważ zrzuty z `mysqldump`/`pg_dump` nie zawierają `DROP`, przywracanie najpierw usuwa tabele celu. Dlatego `restore.yml` *zawsze* najpierw robi i commituje świeży backup przywracanej bazy. Workflow da się uruchomić tylko ręcznie (`workflow_dispatch`), bo nadpisuje dane na żywo.

Następny etap na [roadmapie](https://github.com/baktime/baktime/blob/main/ROADMAP.md) to **automatyczne próby odtwarzania**: cykliczne przywracanie próbki plików i bazy w miejsce tymczasowe i sprawdzanie, że to, co wróciło, jest kompletne.

## Spróbuj

Utwórz prywatne repozytorium [z szablonu](https://github.com/baktime/baktime/generate), podłącz bucket R2 i dodaj pierwszy cel jako sekret. Instrukcja krok po kroku jest na [baktime.github.io](https://baktime.github.io/pl/#start), także po polsku.
