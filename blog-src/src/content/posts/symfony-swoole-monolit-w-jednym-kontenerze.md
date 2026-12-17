---
title: 'Monolit Symfony w jednym kontenerze: swoole-bundle, Mercure i scheduler bez dodatkowych usług'
description: 'Bez nginx, PHP-FPM, crona, konsumenta kolejki, Redisa i osobnego huba Mercure. Kiddo działa jako jeden kontener Dockera obok PostgreSQL. Opisuję, co zastępuje każdą z tych usług, jak wygląda wdrożenie i co pilnuje aplikacji, gdy nikt na nią nie patrzy.'
pubDate: 2026-12-17
tags: ['PHP', 'Symfony', 'Swoole', 'Mercure', 'Docker', 'Open source']
---

Produkcyjna aplikacja Symfony zwykle oznacza kilka usług: nginx z PHP-FPM do obsługi HTTP, `messenger:consume` pod supervisorem do kolejki, Redis albo RabbitMQ jako transport, cron albo osobny konsument dla zadań cyklicznych i hub Mercure, jeśli coś ma trafiać do przeglądarki na żywo. Każdą z tych usług trzeba wdrożyć, skonfigurować i monitorować.

[Kiddo](https://github.com/mleczakm/kiddo), system rezerwacji, który działa jako [Warsztatownia Sensoryczna](https://warsztatowniasensoryczna.pl), ma **jeden kontener z aplikacją i bazę PostgreSQL**. Wszystko inne dzieje się w procesie serwera Swoole. Ten wpis pokazuje, co zastępuje którą usługę i jak to się wdraża. Szczegóły techniczne i błędy, które trzeba było po drodze naprawić, opisałem w [osobnym wpisie o Kiddo na Swoole](/blog/kiddo-swoole-scheduler-coroutines/).

<figure class="figure">
<svg class="diagram" viewBox="0 0 760 360" role="img" aria-label="Porównanie: typowy zestaw sześciu usług wokół aplikacji Symfony obok Kiddo, gdzie jeden kontener ze Swoole zawiera worker HTTP z hubem Mercure i schedulerem oraz dwa task workery, a obok jest tylko PostgreSQL."><title>Typowy zestaw (przykład) / Kiddo</title><text class="d-h" x="20" y="28">Typowy zestaw (przykład)</text><text class="d-h" x="400" y="28">Kiddo</text><rect class="d-mute" x="20" y="48" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="73.0" text-anchor="middle">nginx</text><rect class="d-mute" x="20" y="98" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="123.0" text-anchor="middle">PHP-FPM</text><rect class="d-mute" x="20" y="148" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="173.0" text-anchor="middle">messenger:consume + supervisor</text><rect class="d-mute" x="20" y="198" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="223.0" text-anchor="middle">Redis / RabbitMQ</text><rect class="d-mute" x="20" y="248" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="273.0" text-anchor="middle">cron / konsument schedulera</text><rect class="d-mute" x="20" y="298" width="320" height="40" rx="8"/><text class="d-t" x="180.0" y="323.0" text-anchor="middle">hub Mercure</text><rect class="d-good" x="400" y="48" width="340" height="226" rx="12"/><text class="d-ok-t" x="420" y="72">jeden kontener · serwer Swoole</text><rect class="d-box" x="420" y="86" width="300" height="56" rx="8"/><text class="d-t" x="570.0" y="110.0" text-anchor="middle">worker HTTP</text><text class="d-s" x="570.0" y="128.0" text-anchor="middle">Symfony · hub Mercure · scheduler</text><rect class="d-box" x="420" y="152" width="300" height="50" rx="8"/><text class="d-t" x="570.0" y="173.0" text-anchor="middle">2 × task worker</text><text class="d-s" x="570.0" y="191.0" text-anchor="middle">Messenger: swoole://task</text><rect class="d-box" x="420" y="212" width="300" height="46" rx="8"/><text class="d-t" x="570.0" y="240.0" text-anchor="middle">master + manager</text><rect class="d-box" x="400" y="298" width="340" height="50" rx="8"/><text class="d-t" x="570.0" y="319.0" text-anchor="middle">PostgreSQL</text><text class="d-s" x="570.0" y="337.0" text-anchor="middle">dane i nieudane wiadomości</text></svg>
<figcaption>Po prawej wszystko, co trzeba wdrożyć i monitorować w Kiddo. Po lewej przykładowy zestaw usług, które pełnią te same role.</figcaption>
</figure>

## Co zastępuje co

| Potrzeba | Zwykle | W Kiddo |
|---|---|---|
| HTTP i pliki statyczne | nginx + PHP-FPM | serwer HTTP Swoole ([swoole-bundle](https://github.com/symfony-swoole/swoole-bundle)) |
| Kolejka | `messenger:consume`, supervisor, Redis/RabbitMQ | task workery Swoole (`swoole://task`), nieudane wiadomości w PostgreSQL |
| Zadania cykliczne | cron albo `messenger:consume scheduler_default` | [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler) w workerze #0 |
| Push do przeglądarki | osobny hub Mercure | [swoole-bundle-mercure](https://github.com/mleczakm/swoole-bundle-mercure) w workerach HTTP |
| Kontrola stanu | zewnętrzny monitoring | `/health` z [swoole-bundle-observability](https://github.com/mleczakm/swoole-bundle-observability) i autoheal |

W kontenerze działa pięć procesów: master i manager Swoole, jeden worker HTTP i dwa task workery.

## swoole-bundle: aplikacja startuje raz

W PHP-FPM każde żądanie buduje kernel i kontener od nowa. Ze [swoole-bundle](https://github.com/symfony-swoole/swoole-bundle) aplikacja startuje **raz** i ten sam proces obsługuje kolejne żądania. Bundle daje też task workery, do których Messenger wysyła wiadomości przez transport `swoole://task`:

```dotenv
MESSENGER_TRANSPORT_DSN=swoole://task
```

Nie ma osobnego konsumenta ani brokera. Wiadomości, które się nie udały, trafiają do transportu `failed` w PostgreSQL (`doctrine://default?queue_name=failed`).

Kiddo ma włączone **coroutines**, więc jeden worker obsługuje wiele żądań naraz. Oba moje bundle opisane niżej tego wymagają. Coroutines mają swoją cenę: serwisy ze stanem trzeba wskazać jawnie, bo inaczej żądania widzą nawzajem swoje dane. Tej ceny dotyczy [wpis o Kiddo](/blog/kiddo-swoole-scheduler-coroutines/).

## Scheduler bez crona

Symfony Scheduler normalnie potrzebuje osobnego procesu `messenger:consume scheduler_default`. [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler) uruchamia te same harmonogramy wewnątrz serwera:

```yaml
swoole_bundle_scheduler:
    enabled: true
    interval: 60
```

Zwykłe klasy z `#[AsSchedule]` działają bez zmian. Co robi bundle:

- startuje pętlę **po forku, tylko w workerze #0**, więc harmonogram nigdy nie wykona się dwa razy;
- śpi do najbliższego terminu z harmonogramu, najdłużej `interval` sekund;
- ciężką pracę wysyła przez Messengera do task workerów, a pętla tylko sprawdza, co jest należne;
- po każdym przejściu zwalnia serwisy z puli coroutine, a wyjątki loguje i ponawia;
- zapisuje heartbeat w pamięci współdzielonej. Health check zwraca 503, gdy przejście spóźnia się dłużej niż ustawiony limit.

Harmonogram Kiddo ma 14 zadań. Co 30 sekund importuje maile z potwierdzeniami przelewów, co 5 minut sprawdza wygasłe płatności, codziennie wysyła przypomnienia o zajęciach i w nocy czyści stare dane.

## Mercure bez osobnego huba

[Mercure](https://mercure.rocks) wysyła zdarzenia do przeglądarki przez Server-Sent Events. Zwykle to osobny serwer. [swoole-bundle-mercure](https://github.com/mleczakm/swoole-bundle-mercure) wbudowuje hub w serwer Swoole:

- subskrybentów SSE trzymają workery HTTP;
- `HubInterface::publish()` to wywołanie w tym samym procesie, bez żądania HTTP i bez JWT wydawcy dla własnych aktualizacji;
- worker, który publikuje, przekazuje aktualizację pozostałym workerom przez `Server::sendMessage()`. Aktualizacje z task workerów też trafiają do wszystkich workerów HTTP.

Dlaczego nie zwykły kontroler ze `StreamedResponse`? W trybie coroutines każde żądanie kernela dostaje własne instancje serwisów z puli, np. połączenia z bazą. Połączenie SSE trwa minutami, więc kilka otwartych kart zajęłoby pule i zablokowało zwykłe żądania. Hub działa więc **przed kernelem Symfony**: jedna subskrypcja to jedna coroutine i jeden ograniczony kanał.

W Kiddo hub odświeża ekran „czekam na wpłatę”. Gdy zmieni się status płatności, np. po dopasowaniu przelewu z banku, listener Doctrine po zatwierdzeniu transakcji wysyła komendę, a jej handler publikuje aktualizację na prywatny temat tej płatności:

```php
$this->hub->publish(new Update(
    PaymentStatusTopic::for($command->paymentId),
    json_encode(['payment' => $command->paymentId], \JSON_THROW_ON_ERROR),
    private: true,
));
```

Wcześniej ten widok odpytywał serwer co 3 sekundy. Teraz czeka na push, a odpytywanie co 30 sekund zostało jako zapas ([144bc6e](https://github.com/mleczakm/kiddo/commit/144bc6e)). Twig `mercure()`, ciasteczko autoryzacji i `Discovery` z `symfony/mercure-bundle` działają dalej. Kiddo używa protokołu Mercure 1.0 i heartbeatu co 20 sekund, czyli poniżej 100-sekundowego limitu bezczynności Cloudflare.

Instalacja:

```bash
composer require mleczakm/swoole-bundle-mercure
```

## Wdrożenie

Wdrożenie uruchamia tag w repozytorium. GitHub Actions buduje obraz `prod` i wysyła go do GHCR, a potem Ansible na serwerze:

1. pobiera nowy obraz;
2. uruchamia **migracje na nowym obrazie, zanim zatrzyma stary kontener**, więc stary kod nigdy nie widzi schematu w połowie migracji;
3. uruchamia `app:check-installation`, które przerywa wdrożenie, gdy brakuje wymaganych ustawień;
4. zatrzymuje stary kontener i startuje nowy;
5. czeka, aż `/health` zwróci 200, i ustawia routing w Cloudflare.

Uruchomienie kontenera to jedno polecenie (uproszczone):

```bash
docker run -d --name kiddo \
  --restart always \
  --label autoheal.monitor.enable=true \
  --label autoheal.restart.enable=true \
  --ulimit nofile=65536:524288 \
  --env-file kiddo.env \
  ghcr.io/mleczakm/kiddo:<tag>
```

Nie ma tu wdrożenia bez przerwy. Między zatrzymaniem starego kontenera a startem nowego strona przez chwilę nie odpowiada.

## Co pilnuje aplikacji

„Bezobsługowa” znaczy tu: gdy coś się zepsuje, kontener zrestartuje się sam, zanim zauważy to klient. Składają się na to trzy rzeczy:

- `HEALTHCHECK` w obrazie co 5 sekund wywołuje `curl -f localhost:9501/health`;
- `/health` zwraca 503, gdy zawiedzie którykolwiek check: baza, task worker, wychodzący HTTP, liczba procesów, pamięć (domyślnie próg 1536 MiB) albo heartbeat schedulera. Checki procesów, pamięci i HTTP pochodzą z [swoole-bundle-observability](https://github.com/mleczakm/swoole-bundle-observability), który czyta `/proc` kontenera;
- kontener z etykietą autoheal jest restartowany, gdy Docker oznaczy go jako `unhealthy`. `--restart always` obsługuje przypadek, gdy proces po prostu się zakończy.

To nie powstało od razu. Przez długi czas `/health` zwracał 200, nawet gdy aplikacja wisiała. Zmieniło się to dopiero wtedy, gdy checki zaczęły mierzyć to, co faktycznie się psuło. Tę historię też opisałem we [wpisie o Kiddo](/blog/kiddo-swoole-scheduler-coroutines/#obserwowalność-bez-której-nic-z-tego-by-się-nie-udało).

## Kiedy to ma sens

To dobry układ, gdy masz jedną aplikację na jednym serwerze i nie chcesz utrzymywać pięciu usług wokół niej. Kosztuje to:

- **znajomość long-running PHP**: stan przeżywa żądanie, serwisy ze stanem trzeba wskazać jawnie, a kod przed `fork()` działa w każdym procesie;
- **coroutines** jako wymaganie obu bundli;
- **wspólną historię Mercure przy kilku serwerach**: domyślnie hub nie przechowuje historii. Żeby klienci mogli odtworzyć zdarzenia po ponownym połączeniu, trzeba podać pulę cache i blokady, np. z Redisem, gdy serwerów jest kilka.

Kod wszystkich trzech bundli jest otwarty, na licencji MIT: [swoole-bundle-scheduler](https://github.com/mleczakm/swoole-bundle-scheduler), [swoole-bundle-mercure](https://github.com/mleczakm/swoole-bundle-mercure) i [swoole-bundle-observability](https://github.com/mleczakm/swoole-bundle-observability). Pełna konfiguracja produkcyjna jest w [repozytorium Kiddo](https://github.com/mleczakm/kiddo).
