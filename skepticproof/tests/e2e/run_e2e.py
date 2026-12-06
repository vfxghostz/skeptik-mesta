"""
E2E-проверка интерфейса в Chrome (Playwright) с подменой внешних сервисов.

Запуск (из корня репозитория):
    python3 -m http.server 8080 &
    python3 tests/e2e/run_e2e.py [--shots DIR]

Внешние сервисы (Overpass, Photon, Nominatim, Wikidata, CDN, backend) подменяются,
поэтому тест проверяет логику интерфейса, а не реальные данные OSM и тайлы карты.
"""
import json
import sys
import urllib.parse
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
SHOTS = Path(sys.argv[sys.argv.index('--shots') + 1]) if '--shots' in sys.argv else ROOT / 'shots'
SHOTS.mkdir(parents=True, exist_ok=True)
BASE = 'http://localhost:8080/'
STUB = (ROOT / 'maplibre-stub.js').read_text(encoding='utf-8')

def rect(w, s, e, n):
    return [{'lon': w, 'lat': s}, {'lon': e, 'lat': s}, {'lon': e, 'lat': n}, {'lon': w, 'lat': n}, {'lon': w, 'lat': s}]

BOUNDARIES = {
    'almaty': (2465058, 'Алматы', '4', rect(76.75, 43.15, 77.05, 43.35)),
    'astana': (2491223, 'Астана', '4', rect(71.30, 51.05, 71.60, 51.25)),
    'aktobe': (3397999, 'Ақтөбе Қ.Ә.', '6', rect(57.00, 50.20, 57.40, 50.40)),
}

def boundary_response(query):
    lat = float(query.split('is_in(')[1].split(',')[0])
    city = 'almaty' if lat < 45 else 'astana' if lat > 51 else 'aktobe'
    rid, name, lvl, ring = BOUNDARIES[city]
    return {'elements': [
        {'type': 'relation', 'id': 1, 'tags': {'boundary': 'administrative', 'admin_level': lvl, 'name': 'Область'}, 'members': []},
        {'type': 'relation', 'id': rid, 'tags': {'boundary': 'administrative', 'admin_level': lvl, 'name': name},
         'members': [{'type': 'way', 'role': 'outer', 'geometry': ring[:3]}, {'type': 'way', 'role': 'outer', 'geometry': ring[2:]}]},
    ]}

ZONE = {'elements': [
    {'type': 'node', 'id': 101, 'lat': 43.2385, 'lon': 76.9140, 'tags': {'amenity': 'cafe', 'name': 'Кофейня «Тест»', 'addr:street': 'проспект Абая', 'addr:housenumber': '10', 'website': 'https://example.kz', 'opening_hours': 'Mo-Su 08:00-22:00', 'wikidata': 'Q123'}, 'timestamp': '2026-09-14T10:00:00Z', 'version': 7},
    {'type': 'node', 'id': 102, 'lat': 43.2370, 'lon': 76.9100, 'tags': {'amenity': 'restaurant', 'name': 'Ресторан на углу'}, 'timestamp': '2025-02-01T10:00:00Z', 'version': 2},
    {'type': 'node', 'id': 103, 'lat': 43.2400, 'lon': 76.9150, 'tags': {'amenity': 'cafe'}, 'timestamp': '2024-02-01T10:00:00Z', 'version': 1},
    {'type': 'node', 'id': 201, 'lat': 43.2382, 'lon': 76.9130, 'tags': {'highway': 'bus_stop', 'name': 'Абая'}, 'timestamp': '2024-02-01T10:00:00Z', 'version': 1},
    {'type': 'node', 'id': 202, 'lat': 43.2395, 'lon': 76.9175, 'tags': {'railway': 'station', 'station': 'subway', 'name': 'Байконур'}, 'timestamp': '2024-02-01T10:00:00Z', 'version': 1},
    {'type': 'way', 'id': 301, 'center': {'lat': 43.2360, 'lon': 76.9160}, 'tags': {'landuse': 'construction', 'name': 'ЖК на стройке'}, 'timestamp': '2026-05-01T10:00:00Z', 'version': 3},
    {'type': 'way', 'id': 401, 'center': {'lat': 43.2420, 'lon': 76.9080}, 'tags': {'leisure': 'park', 'name': 'Сквер'}, 'timestamp': '2024-02-01T10:00:00Z', 'version': 1},
    # за границей города — должен быть исключён
    {'type': 'node', 'id': 999, 'lat': 43.40, 'lon': 76.95, 'tags': {'shop': 'mall', 'name': 'Saya Park'}, 'timestamp': '2024-02-01T10:00:00Z', 'version': 1},
]}

VERIFY = {
    'mode': 'place', 'model': 'gemini-3.8-flash', 'checkedAt': '2026-11-26T09:30:00Z', 'grounded': True,
    'searchQueries': ['Кофейня Тест Абая 10 Алматы'],
    'summary': 'Небольшая кофейня на проспекте Абая. Есть упоминания в справочнике и на сайте заведения.',
    'overall': {'status': 'partial', 'explanation': 'Существование и адрес подтверждаются, часы работы — нет.'},
    'claims': [
        {'id': 'c1', 'text': 'Кофейня существует в Алматы', 'status': 'confirmed', 'explanation': 'Есть карточка в 2GIS и сайт заведения.', 'sourceIds': [1, 2]},
        {'id': 'c2', 'text': 'Находится по адресу проспект Абая, 10', 'status': 'partial', 'explanation': 'Адрес совпадает в одном источнике.', 'sourceIds': [1]},
        {'id': 'c3', 'text': 'Работает ежедневно с 8 до 22', 'status': 'insufficient', 'explanation': 'Часы работы найти не удалось.', 'sourceIds': []},
        {'id': 'c4', 'text': 'Открыта в 2015 году', 'status': 'contradiction', 'explanation': 'Источники называют 2015 и 2019 год.', 'sourceIds': [2]},
    ],
    'contradictions': ['Год открытия: 2015 по сайту, 2019 по справочнику.'],
    'gaps': ['Нет официальной регистрации ИП/ТОО в найденных источниках.'],
    'sources': [
        {'id': 1, 'title': '2GIS — Кофейня Тест', 'domain': '2gis.kz', 'url': 'https://2gis.kz/almaty/firm/1', 'resolved': True, 'type': 'reference', 'typeLabel': 'Справочник / карты', 'supports': ['Есть карточка в 2GIS и сайт заведения.']},
        {'id': 2, 'title': 'example.kz', 'domain': 'example.kz', 'url': 'https://example.kz/', 'resolved': True, 'type': 'other', 'typeLabel': 'Другой сайт', 'supports': []},
    ],
    'notes': [],
}

PHOTON = {'features': [
    {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [71.4036, 51.1325]}, 'properties': {'osm_type': 'W', 'osm_id': 555, 'osm_key': 'shop', 'osm_value': 'mall', 'name': 'Хан Шатыр', 'city': 'Астана'}},
    {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [76.9140, 43.2385]}, 'properties': {'osm_type': 'N', 'osm_id': 101, 'osm_key': 'amenity', 'osm_value': 'cafe', 'name': 'Кофейня «Тест»', 'street': 'проспект Абая', 'housenumber': '10', 'city': 'Алматы'}},
]}

state = {'verify_calls': 0, 'zone_queries': [], 'verify_fail': False, 'verify_bodies': [], 'osm_down': False}

def route_handler(route):
    url = route.request.url
    if 'maplibre-gl' in url and url.endswith('.js'):
        return route.fulfill(status=200, content_type='application/javascript', body=STUB)
    if 'maplibre-gl' in url and url.endswith('.css'):
        return route.fulfill(status=200, content_type='text/css', body='')
    if 'fonts.googleapis' in url or 'fonts.gstatic' in url:
        return route.fulfill(status=200, content_type='text/css', body='')
    if 'interpreter' in url and state['osm_down']:
        state['osm_hits'] = state.get('osm_hits', 0) + 1
        return route.fulfill(status=504, content_type='text/plain', body='Gateway Timeout')
    if 'interpreter' in url:
        q = urllib.parse.unquote_plus(route.request.post_data.split('data=', 1)[1])
        if 'is_in(' in q:
            return route.fulfill(status=200, content_type='application/json', body=json.dumps(boundary_response(q)))
        if 'around:' in q:
            state['zone_queries'].append(q)
            return route.fulfill(status=200, content_type='application/json', body=json.dumps(ZONE))
        if 'node(101)' in q:
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'elements': [ZONE['elements'][0]]}))
        if 'way(555)' in q:
            el = {'type': 'way', 'id': 555, 'center': {'lat': 51.1325, 'lon': 71.4036}, 'tags': {'shop': 'mall', 'name': 'Хан Шатыр'}, 'timestamp': '2026-01-01T00:00:00Z', 'version': 40}
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'elements': [el]}))
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'elements': []}))
    if 'photon.komoot.io' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(PHOTON))
    if 'nominatim' in url and '/reverse' in url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'address': {'road': 'проспект Абая', 'house_number': '12', 'city_district': 'Алмалинский район'}, 'display_name': 'проспект Абая, 12'}))
    if 'nominatim' in url and '/search' in url:
        return route.fulfill(status=200, content_type='application/json', body='[]')
    if 'wikidata.org' in url:
        body = {'entities': {'Q123': {'labels': {'ru': {'value': 'Кофейня Тест'}}, 'claims': {'P625': [{'mainsnak': {'datavalue': {'value': {'latitude': 43.2387, 'longitude': 76.9142}}}}]}}}}
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(body))
    if url.startswith('https://api.test/'):
        state['verify_calls'] += 1
        try:
            state['verify_bodies'].append(json.loads(route.request.post_data or '{}'))
        except Exception:
            pass
        if state['verify_fail']:
            return route.fulfill(status=429, content_type='application/json', body=json.dumps({'error': {'code': 'rate_limited', 'message': 'Слишком много проверок подряд. Подождите минуту.'}}))
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(VERIFY))
    if url.startswith(BASE):
        return route.continue_()
    return route.abort()

def check(cond, msg):
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond:
        check.failed += 1
check.failed = 0

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='ru-RU')
    ctx.route('**/*', route_handler)
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))

    print('1. Загрузка и граница города')
    page.goto(BASE + '?api=https://api.test')
    page.wait_for_function('window.__skeptik && window.__skeptik.state.boundaries.almaty')
    b = page.evaluate('window.__skeptik.state.boundaries.almaty')
    check(b['areaId'] == 3602465058 and not b['approximate'], 'граница Алматы загружена из OSM, area id верный')
    page.screenshot(path=str(SHOTS / '01-start.png'))

    print('2. Валидация формы')
    page.click('#btn-analyze')
    check(page.is_visible('#form-error') and 'точку' in page.inner_text('#form-error'), 'понятная ошибка без точки и категории')

    print('3. Точка по клику на карте')
    page.evaluate("window.__stubMap.fire('click', {lngLat: {lng: 76.9126, lat: 43.2380}})")
    page.wait_for_function("document.querySelector('#point-address').textContent.includes('Абая')")
    check('43.23800' in page.inner_text('#point-coords'), 'координаты точки показаны')
    check('Алмалинский' in page.inner_text('#point-address'), 'адрес точки получен обратным геокодированием')

    print('4. Анализ зоны')
    page.select_option('#category', 'cafe')
    page.click('#btn-analyze')
    page.wait_for_selector('#results .counts')
    q = state['zone_queries'][-1]
    check('area' not in q and 'around:' in q, 'запрос Overpass без медленного area-фильтра')
    counts = page.eval_on_selector_all('#results .count-num', 'els => els.map(e => e.textContent)')
    check(counts == ['3', '2', '1', '1'], f'счётчики по группам: {counts}')
    names = page.evaluate('window.__skeptik.state.places.map(p => p.name)')
    check('Saya Park' not in names, 'объект за границей города (Saya Park) исключён')
    check('за границей города исключено' in page.inner_text('#results .results-head'), 'пользователю сказано, сколько объектов исключено')
    page.screenshot(path=str(SHOTS / '02-analysis.png'))

    print('5. Фильтр слоёв')
    page.click('#results .count[data-group="transport"]')
    check(page.get_attribute('#results .count[data-group="transport"]', 'aria-pressed') == 'false', 'слой транспорта выключается')
    page.click('#results .count[data-group="transport"]')

    print('5б. AI-проверка планов района')
    page.click('#btn-area-check')
    page.wait_for_selector('#area-check-body .claims')
    check(page.is_visible('#area-check-body .overall'), 'итог проверки района показан')
    check(page.query_selector('#area-check-body details.area-sources') is not None, 'источники района доступны')
    check(page.inner_text('#btn-area-check') == 'Проверить заново', 'доступна повторная проверка')

    print('5в. Проверка обещания')
    page.fill('#promise-text', '')
    page.click('#btn-promise')
    check(page.is_visible('#promise-error'), 'без текста обещания — понятная ошибка')
    page.click('#promise-examples .example-chip >> nth=0')
    check(page.input_value('#promise-text') == 'Рядом скоро откроют станцию LRT', 'пример подставляется в поле')
    page.click('#btn-promise')
    page.wait_for_selector('#promise-result .claims')
    body = state['verify_bodies'][-1]
    check(body.get('mode') == 'promise' and body['promise']['text'] == 'Рядом скоро откроют станцию LRT', 'на сервер ушёл режим promise с текстом обещания')
    check(abs(body['promise']['lat'] - 43.238) < 0.01, 'обещание привязано к выбранной точке')
    check(page.query_selector('#promise-result details.area-sources') is not None, 'источники обещания доступны')
    hist = page.evaluate("JSON.parse(localStorage.getItem('skeptik.history.v1') || localStorage.getItem(Object.keys(localStorage).find(k => k.includes('history'))) || '[]')")
    check(any(h.get('kind') == 'promise' for h in hist), 'проверка обещания сохранена в истории')
    page.screenshot(path=str(SHOTS / '05b-promise.png'))

    print('5г. Главный экран, итог одной строкой, отчёт PDF')
    order = page.evaluate("[...document.querySelectorAll('#view-point > *')].map(e => e.id || e.className)")
    check(order.index('promise-box') < order.index('point-box') < order.index('analysis-form'), f'проверка обещаний стоит наверху: {order[:4]}')
    check(page.inner_text('#promise-title') == 'Что вам обещают про это место?', 'заголовок главной функции')
    check('Место:' in page.inner_text('#promise-point'), 'в блоке обещания видно выбранное место')
    line = page.inner_text('#results .summary-line')
    check(line.startswith('Конкуренция') and 'Транспорт' in line and 'стройка в' in line, f'итог одной строкой: {line}')
    with ctx.expect_page() as pinfo:
        page.click('#btn-pdf')
    rep = pinfo.value
    rep.wait_for_selector('h1')
    rtext = rep.inner_text('body')
    check('Отчёт по точке' in rtext and 'проспект Абая' in rtext, 'отчёт открыт: заголовок и адрес')
    check('Конкуренция' in rtext and 'Кофейня «Тест»' in rtext and 'Байконур' in rtext, 'в отчёте итог, конкуренты и транспорт')
    check('«Рядом скоро откроют станцию LRT»' in rtext and 'https://' in rtext, 'в отчёте проверка обещания со ссылками')
    check('Сохранить в PDF' in rtext, 'есть кнопка сохранения в PDF')
    rep.screenshot(path=str(SHOTS / '05c-report.png'), full_page=True)
    rep.close()
    page.screenshot(path=str(SHOTS / '02b-area.png'), full_page=False)

    print('6. Список мест и карточка')
    page.click('#tab-places')
    rows = page.eval_on_selector_all('#place-list .place-row-name', 'els => els.map(e => e.textContent)')
    check(len(rows) == 6, f'в списке 6 именованных объектов (без безымянного): {len(rows)}')
    page.uncheck('#hide-unnamed')
    check(len(page.query_selector_all('#place-list .place-row')) == 7, 'безымянный показывается по запросу')
    page.fill('#places-filter', 'кофейня')
    check(len(page.query_selector_all('#place-list .place-row')) == 1, 'фильтр по названию')
    page.click('#place-list .place-row')
    page.wait_for_selector('#place-card:not([hidden])')
    check(page.inner_text('#card-title') == 'Кофейня «Тест»', 'карточка открыта')
    info = page.inner_text('#cview-info')
    check('проспект Абая, 10' in info and 'Алматы' in info and '43.23850' in info, 'адрес, город, координаты в карточке')
    check('node/101' in info and 'ODbL' in info, 'происхождение данных указано')
    page.wait_for_function("document.querySelector('#wikidata-check').textContent.includes('совпадают')")
    check(True, 'независимая сверка с Wikidata выполнена')
    page.screenshot(path=str(SHOTS / '03-card.png'))

    print('7. AI-проверка')
    page.click('#card-verify')
    page.wait_for_selector('#cview-check .claims')
    check(state['verify_bodies'][-1].get('mode') == 'place', 'запрос к backend отправлен (проверка места)')
    verdicts = page.eval_on_selector_all('#cview-check .claim .verdict', 'els => els.map(e => e.textContent)')
    check(verdicts == ['Подтверждено', 'Частично', 'Мало данных', 'Противоречие'], f'статусы: {verdicts}')
    check('Противоречия' in page.inner_text('#cview-check'), 'противоречия показаны')
    check(page.inner_text('#sources-badge') == '2', 'счётчик источников')
    page.screenshot(path=str(SHOTS / '04-check.png'), full_page=False)
    page.click('#cview-check .fn[data-source="2"]')
    check(page.is_visible('#cview-sources') and page.is_visible('#src-2'), 'сноска открывает источник')
    src = page.inner_text('#cview-sources')
    check('2gis.kz' in src and 'Дата проверки' in src, 'источник с доменом, типом и датой проверки')
    links = page.eval_on_selector_all('#cview-sources a', 'els => els.map(e => [e.href, e.rel])')
    check(all(r == 'noopener noreferrer' for _, r in links), 'ссылки открываются безопасно')
    page.screenshot(path=str(SHOTS / '05-sources.png'))

    print('8. История')
    page.click('[data-open="modal-history"]')
    check('Кофейня «Тест»' in page.inner_text('#history-list'), 'проверка в истории')
    page.keyboard.press('Escape')

    print('9. Ошибка backend')
    state['verify_fail'] = True
    page.click('#ctab-check')
    page.click('#cview-check #check-retry')
    page.wait_for_selector('#cview-check .error-box')
    check('Лимит' in page.inner_text('#cview-check') or 'Подождите' in page.inner_text('#cview-check'), 'понятная ошибка лимита, без фиктивных выводов')
    state['verify_fail'] = False
    page.click('#card-back')

    print('10. Поиск: результат из другого города')
    page.click('#search-input')
    page.fill('#search-input', 'хан шатыр')
    page.wait_for_selector('#search-results .option')
    opts = page.inner_text('#search-results')
    check('Другой город' in opts and 'Астана' in opts, 'Хан Шатыр помечен как место в Астане')
    check(opts.count('Кофейня «Тест»') == 1, 'место Алматы показано в результатах')
    page.screenshot(path=str(SHOTS / '06-search.png'))
    page.click('#search-results .option-muted')
    page.wait_for_function("document.querySelector('.city-btn[data-city=astana]').getAttribute('aria-checked') === 'true'")
    page.wait_for_selector('#place-card:not([hidden])')
    check(page.inner_text('#card-title') == 'Хан Шатыр' and 'Астана' in page.inner_text('#card-sub'), 'переход в Астану и карточка Хан Шатыра')
    page.click('#card-back')

    print('11. Поиск по координатам Алматы, находясь в Астане')
    page.fill('#search-input', '43.2385, 76.9140')
    page.wait_for_selector('#search-results .option')
    check('Алматы' in page.inner_text('#search-results'), 'определён город по координатам')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    page.wait_for_function("document.querySelector('.city-btn[data-city=almaty]').getAttribute('aria-checked') === 'true'")
    check(True, 'город переключён на Алматы по координатам')

    print('12. Актобе')
    page.click('.city-btn[data-city="aktobe"]')
    page.wait_for_function('window.__skeptik.state.boundaries.aktobe')
    ab = page.evaluate('window.__skeptik.state.boundaries.aktobe')
    check(ab['osmId'] == 14210662 and not ab['approximate'], 'граница Актобе загружена из файла сайта')
    page.screenshot(path=str(SHOTS / '07-aktobe.png'))

    print('12б. Пример: Актобе, когда OpenStreetMap не отвечает')
    state['osm_down'] = True
    page.click('.city-btn[data-city="almaty"]')
    page.wait_for_function("document.querySelector('.city-btn[data-city=almaty]').getAttribute('aria-checked') === 'true'")
    page.click('#tab-point')
    page.click('#btn-demo')
    page.wait_for_function("window.__skeptik.state.analysis && window.__skeptik.state.analysis.source === 'demo'", timeout=15000)
    st = page.evaluate("({ city: window.__skeptik.state.cityId, n: window.__skeptik.state.places.length, comp: window.__skeptik.state.places.filter(p => p.group === 'competitors').length, names: window.__skeptik.state.places.filter(p => !p.unnamed).map(p => p.group + '|' + p.displayName) })")
    check(st['city'] == 'aktobe', 'город переключён на Актобе')
    check(st['comp'] > 20, f"конкуренты из сохранённых данных: {st['comp']}")
    check(page.input_value('#promise-text') == 'Рядом скоро откроют станцию LRT', 'обещание для показа подставлено')
    check('Пример: сохранённый снимок' in page.inner_text('#results .results-head'), 'честно подписано, что это сохранённый снимок')
    check(page.inner_text('#results .summary-line').startswith('Конкуренция высокая'), 'итог по Актобе посчитан')
    stops = [n for n in st['names'] if n.startswith('transport|')]
    check(len(stops) == len(set(stops)), f'остановки без дублей: {len(stops)}')
    page.screenshot(path=str(SHOTS / '07b-demo.png'))
    state['osm_down'] = False

    print('13. Доступность клавиатуры')
    page.focus('#tab-point')
    page.keyboard.press('ArrowRight')
    check(page.evaluate("document.activeElement.id") == 'tab-places', 'вкладки переключаются стрелками')

    print('14. Мобильная версия')
    m = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, locale='ru-RU')
    m.route('**/*', route_handler)
    mp = m.new_page()
    mp.on('pageerror', lambda e: errors.append(str(e)))
    mp.goto(BASE + '?api=https://api.test&city=almaty&pt=43.23800,76.91260')
    mp.wait_for_function("document.querySelector('#point-box').dataset.state === 'filled'")
    check(True, 'точка восстановлена из ссылки')
    mp.select_option('#category', 'cafe')
    mp.click('#btn-analyze')
    mp.wait_for_selector('#results .counts')
    overflow = mp.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
    check(not overflow, 'нет горизонтальной прокрутки на мобильном')
    mp.screenshot(path=str(SHOTS / '08-mobile.png'), full_page=True)
    m.close()

    real_errors = [e for e in errors if 'ERR_FAILED' not in e and 'net::' not in e and '429' not in e]  # 429 — намеренный тест лимита
    check(not real_errors, f'ошибок в консоли нет: {real_errors[:3]}')
    browser.close()

print(f"\nИтог: {'OK' if not check.failed else f'провалено {check.failed}'}")
sys.exit(1 if check.failed else 0)
