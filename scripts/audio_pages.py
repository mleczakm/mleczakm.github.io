"""Generate the PWA, demos and themes for both editions from one set of sources."""
from html import escape
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'templates/audio'
POLISH = {
    'Listen to your computer in the browser of any phone, over your own Wi-Fi.':
        'Słuchaj dźwięku z komputera w przeglądarce telefonu przez domową sieć Wi-Fi.',
    'This computer': 'Ten komputer', 'Others can listen to': 'Udostępniaj dźwięk',
    'Everything this computer plays': 'Dźwięk systemowy', 'Connect to another device': 'Połącz z urządzeniem',
    'Listen to it on this phone': 'Słuchaj na telefonie', 'Others can send sound here': 'Odbieraj dźwięk na',
    'Virtual microphone for other apps': 'Wirtualny mikrofon dla aplikacji',
    'Send it this phone’s sound': 'Wysyłaj dźwięk telefonu', 'Listen to it on': 'Odtwarzaj na',
    'Default speakers': 'Domyślne głośniki', 'Show QR code': 'Pokaż kod QR',
    '>Microphone<': '>Mikrofon<',
    'Playing, 80 ms behind': 'Odtwarzanie, 80 ms opóźnienia',
}
VIOLET = {
    '#011621': '#170f48', '#082330': '#201458', '#092532': '#291e63', '#0c3040': '#372879',
    '#103141': '#393080', '#124a55': '#5342a5', '#14343f': '#433486', '#144045': '#433382',
    '#14404b': '#443882', '#24404c': '#483b81', '#30515e': '#574b8e', '#35525e': '#6155a0',
    '#58737f': '#877abf', '#68dbce': '#c5b6ff', '#b3c9d1': '#d2cbfc', '#ffb44d': '#eafa37',
    '#ffca7e': '#f6ff8e', '#06303c': '#382585',
}

def build(check=False):
    catalog_path = SOURCE / 'languages.json'
    languages = json.loads(catalog_path.read_text(encoding='utf-8'))
    for code, messages in languages.items():
        assert messages.keys() == languages['en'].keys(), code
        assert all(messages.values()) and '{ms}' in messages['playing'], code
    for slug, name, wordmark, lang in [('audioahoy', 'AudioAhoy', 'Audio<b>Ahoy</b>', 'en'),
                                       ('grajtam', 'GrajTam', 'Graj<b>Tam</b>', 'pl')]:
        dest = ROOT / 'aplikacje' / slug
        mark = (dest / 'mark.svg').read_text().split('>', 1)[1].split('</svg>')[0].strip()
        for template in sorted(SOURCE.rglob('*')):
            if not template.is_file() or template == catalog_path:
                continue
            path = dest / template.relative_to(SOURCE)
            data = template.read_text()
            if template.name == 'app.js':
                data = data.replace('@languages@', json.dumps(languages, ensure_ascii=False))
            if template.name == 'index.html':
                for key, value in languages[lang].items():
                    data = data.replace(f'@text.{key}@', escape(value, quote=False))
            data = data.replace('@slug@', slug).replace('@name@', name)
            data = data.replace('@lang@', lang).replace('@wordmark@', wordmark).replace('@mark@', mark.replace('\n', ''))
            if lang == 'pl':
                for source, value in VIOLET.items():
                    data = data.replace(source, value)
                if template.name in ('demo.js', 'index.html'):
                    for source, value in POLISH.items():
                        data = data.replace(source, value)
                if template.name == 'demo.js':
                    data = data.replace("'Connect'", "'Połącz'").replace("'Disconnect'", "'Rozłącz'")
            if check:
                assert data == path.read_text(), f'{path} needs regeneration'
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(data)
