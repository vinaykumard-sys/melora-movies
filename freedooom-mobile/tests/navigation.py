"""Offline mobile regression suite. Run with Playwright and Chromium installed."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, shutil

assets = Path(__file__).resolve().parents[1] / 'assets'
movies = json.loads((assets / 'catalog.json').read_text())
assert len(set(m['lang'] for m in movies)) == 13
assert all((assets / m['poster']).is_file() for m in movies)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
    for w, h, scale, mobile in [(412, 915, 2, True), (844, 390, 2, True), (768, 1024, 1, False)]:
        ctx = browser.new_context(viewport=dict(width=w, height=h), device_scale_factor=scale,
                                  is_mobile=mobile, has_touch=True)
        page = ctx.new_page()
        errors = []
        history = {}
        probes = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def route(r):
            url = r.request.url
            path = url.split('invalid/')[-1]
            if path in ('', 'catalog.json', 'direct.json', 'backends.json', 'manrope.woff2') or path.startswith(('art/', 'fonts/')):
                r.fulfill(path=assets / (path or 'index.html'))
            elif path == 'progress':
                r.fulfill(json=history)
            elif path == 'pref':
                r.fulfill(body='Original')
            elif path.startswith('origlang?'):
                r.fulfill(body='Telugu' if 'tt20850406' in url else '')
            elif path == 'providers':
                rows = json.loads((assets / 'providers.json').read_text())
                for row in rows:
                    if row['name'] == 'ArrowTV':
                        row['adapter'] = 'ArrowTV'
                r.fulfill(json=rows)
            elif path == 'sites':
                r.fulfill(json=['ArrowTV', 'Catflix', '7Movies', 'LE MOVIE'])
            elif path.startswith(('check?', 'measure?')):
                probes.append(path)
                r.abort()
            else:
                r.abort()

        page.route('**/*', route)

        # 0. Corrupt localStorage must not lock the app on "Loading library…"
        page.add_init_script("""() => {
            if (!sessionStorage.corruptTested) {
                sessionStorage.corruptTested = '1'
                localStorage.saved = '{corrupt'
                localStorage.origLangCache = '[bad'
            }
        }""")
        page.goto('https://movies.freedooom.invalid/')
        intercept = """() => {
            window.visits=[]
            window.audioChanges=[]
            openSite=(...args)=>visits.push(args)
            notifyAudio=lang=>audioChanges.push(lang)
        }"""
        page.evaluate(intercept)
        page.wait_for_selector('.hero .play')

        # 1. Play-first Hero, Home rails, fonts, and zero horizontal overflow
        assert page.locator('h2', has_text='Watch free now').count() == 1
        assert page.locator('h2', has_text='Shows').count() == 1
        assert page.locator('h2', has_text='Anime').count() == 1
        loaded_fonts = page.evaluate("() => document.fonts.ready.then(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family))")
        assert any('Plus Jakarta Sans' in f for f in loaded_fonts), loaded_fonts
        assert any('Inter' in f for f in loaded_fonts), loaded_fonts
        overflow = page.evaluate("""() => [...document.querySelectorAll('body *')].filter(e => {
            const r = e.getBoundingClientRect()
            return r.width > 0 && r.right > innerWidth + 1 && !e.closest('.strip,.season-tabs,.row')
        }).map(e => e.className || e.tagName).slice(0, 5)""")
        assert not overflow, f'Horizontal overflow at {w}x{h}: {overflow}'

        # 2. Profile sheet opens cleanly from topbar
        page.locator('header .profile').click()
        assert page.get_by_role('dialog', name='My Melora Movies').is_visible()
        page.locator('.scrim:not([hidden]) footer button').click()

        # 3. Hero Detail -> Preferred audio sheet (17 languages, cancel vs apply)
        page.locator('.hero .info').click()
        assert page.locator('aside h1').inner_text() == 'RRR'
        page.locator('aside .lang').click()
        choices = page.get_by_role('dialog', name='Preferred audio')
        assert choices.is_visible()
        assert choices.get_by_role('radio').count() == 17
        assert choices.locator('[aria-checked=true]').inner_text() == 'Original (Telugu)'
        page.locator('.scrim:not([hidden]) footer button').click()
        assert page.evaluate("prefLang === 'Original' && audioChanges.length === 0")
        page.locator('aside .lang').click()
        choices.get_by_role('radio', name='Italian').click()
        assert not choices.is_visible()
        assert page.evaluate("prefLang === 'Italian' && localStorage.prefLang === 'Italian'")
        page.locator('aside .lang').click()
        choices.get_by_role('radio', name='Original (Telugu)').click()
        assert page.evaluate("prefLang === 'Original'")
        assert page.evaluate("audioChanges") == ['Italian', 'Original']
        page.locator('aside .close').click()

        # 4. Open a movie from rail, save to My list, verify no source/provider picker is shown
        page.get_by_role('button', name='Vikram 2022').first.click()
        assert page.locator('aside').is_visible()
        assert page.locator('aside h1').inner_text() == 'Vikram'
        assert page.locator('aside .change').count() == 0
        assert page.locator('aside .sources').count() == 0
        page.locator('aside .save').click()
        assert 'In my list' in page.locator('aside .save').inner_text()
        page.evaluate('goBack()')

        # 5. Explore -> Languages -> Telugu offline selection -> Back
        page.locator('nav.tabs button', has_text='Explore').click()
        page.locator('.category', has_text='Telugu').click()
        page.wait_for_selector('text=Offline selection')
        assert page.locator('.grid button').count() == 7
        page.evaluate('goBack()')
        assert page.locator('.category', has_text='Telugu').is_visible()

        # 6. My list -> Play goes directly to Auto
        page.locator('nav.tabs button', has_text='My list').click()
        assert page.locator('.poster').count() == 1
        page.locator('.poster').first.click()
        page.locator('aside .play').click()
        assert page.evaluate('visits.length===1 && visits[0][0]==="Auto" && visits[0][2]==="Vikram"')
        page.evaluate('restoreSource();goBack()')

        # 7. Hero info -> Play goes directly to Auto and restoreSource(true) keeps clean retry message
        page.locator('nav.tabs button', has_text='Home').click()
        page.locator('.hero .info').click()
        page.locator('aside .play').click()
        assert page.evaluate('visits[visits.length-1][0]==="Auto"')
        page.evaluate('restoreSource(true)')
        assert 'try again' in page.locator('aside small').inner_text()
        assert 'Direct backends' not in page.locator('aside small').inner_text()
        page.evaluate('restoreSource();goBack()')

        # 8. Combined Search (Movies + Shows + Anime) + Series Detail
        page.locator('nav.tabs button', has_text='Search').click()
        page.locator('.page input').fill('One Piece')
        page.wait_for_selector('text=Search offline')
        assert page.locator('.grid .poster').count() == 2

        if w == 412:
            op_meta = {
                'meta': {
                    'id': 'tt0388629',
                    'imdb_id': 'tt0388629',
                    'moviedb_id': 37854,
                    'name': 'One Piece',
                    'description': 'Pirate adventure.',
                    'videos': [
                        {'season': 0, 'episode': 1, 'title': 'Special OVA', 'released': '2000-01-01T00:00:00.000Z'},
                        {'season': 1, 'episode': 1, 'title': 'I am Luffy!', 'released': '1999-10-20T00:00:00.000Z'},
                        {'season': 1, 'episode': 2, 'title': 'Recap Special Summary', 'released': '1999-10-27T00:00:00.000Z'},
                        {'season': 1, 'episode': 3, 'title': 'Morgan versus Luffy!', 'released': '1999-11-03T00:00:00.000Z'},
                        {'season': 2, 'episode': 1, 'title': 'Future Unreleased Episode', 'released': '2099-01-01T00:00:00.000Z'},
                    ],
                }
            }
            page.route('**/meta/series/tt0388629.json', lambda r: r.fulfill(json=op_meta))
            page.get_by_role('button', name='One Piece 1999').click()
            page.locator('.season-tabs button', has_text='Specials').wait_for(timeout=3000)
            assert page.locator('.season-tabs button', has_text='Season 1').count() == 1
            assert page.locator('.season-tabs button', has_text='Specials').count() == 1
            # Playing episode S1 E1 must compute Next Episode = S1 E3 and use Auto playback
            page.locator('.ep-card').first.click()
            last_visit = page.evaluate('visits[visits.length - 1]')
            assert last_visit[0] == 'Auto' and last_visit[3]['type'] == 'series'
            assert last_visit[3]['season'] == 1 and last_visit[3]['episode'] == 1
            assert last_visit[3]['nextSeason'] == 1 and last_visit[3]['nextEpisode'] == 3, last_visit[3]
            page.evaluate('goBack()')

        # Reset preferred back to Auto for remaining tests
        page.evaluate("preferred = localStorage.movieSite = 'Auto'")

        # 9. Leaving details before async IMDb lookup resolves must NEVER launch playback
        visits_before = page.evaluate('visits.length')
        page.evaluate("""() => {
          const original=get
          get=()=>new Promise(resolve=>window.finish=()=>resolve({meta:{moviedb_id:603}}))
          openMovie({id:'tt0133093',name:'The Matrix'},true)
          goBack();finish();get=original
        }""")
        assert page.evaluate('visits.length') == visits_before and not probes

        # 10. FMHY Providers directory via Profile sheet
        page.locator('header .profile').click()
        page.locator('.scrim:not([hidden]) .choices button', has_text='Providers').click()
        page.locator('.entries button').first.wait_for()
        assert page.locator('.entries button').count() == 12
        page.get_by_role('button', name='Next', exact=True).click()
        assert page.locator('.directory output').inner_text().startswith('13')
        page.get_by_placeholder('Find a site').fill('arrowtv.net')
        assert page.locator('.entries button').count() == 1
        assert '18/18' in page.locator('.entries button').inner_text()
        page.get_by_placeholder('Find a site').fill('not-a-provider')
        assert 'No sites' in page.locator('.directory output').inner_text()

        # 11. Progress persistence: Continue Watching + Next Episodes rail
        history['tt1727587'] = dict(seconds=127, duration=900, updated=10)
        history['movie:tt20850406'] = dict(
            seconds=1420, duration=9600, updated=30, completed=False,
            meta=dict(id='tt20850406', imdb_id='tt20850406', moviedb_id='894803', type='movie',
                      name='Sita Ramam', releaseInfo='2022', lang='Telugu', poster='', background='')
        )
        history['series:tt0388629:s1e12'] = dict(
            seconds=0, duration=1440, updated=25, completed=True,
            meta=dict(id='tt0388629', imdb_id='tt0388629', moviedb_id='37854', type='series',
                      name='One Piece', releaseInfo='1999', lang='Japanese', season=1, episode=12,
                      nextSeason=1, nextEpisode=13, nextLabel='S1 E13')
        )
        history['series:tt11737520:s1e1'] = dict(
            seconds=605, duration=3600, updated=20, completed=False,
            meta=dict(id='tt11737520', imdb_id='tt11737520', moviedb_id='111110', type='series',
                      name='One Piece (Live Action)', releaseInfo='2023', lang='English', season=1, episode=1)
        )
        page.reload()
        page.wait_for_selector('.watching')
        assert page.locator('.watching .poster').count() == 3
        assert 'Sita Ramam' in page.locator('.watching .poster').first.get_attribute('aria-label')
        assert page.locator('.next-eps button').count() == 1
        assert 'S1 E13' in page.locator('.next-eps button').first.inner_text()
        page.locator('.watching button[aria-label="Sintel 2010"]').click()
        assert page.locator('aside .restart').is_visible()
        assert page.locator('aside .play').inner_text() == 'Resume 2:07'
        page.evaluate('nativeProgress("tt1727587",0);nativeProgress("movie:tt20850406",0);nativeProgress("series:tt11737520:s1e1",0);goBack()')
        assert page.locator('.watching').count() == 0

        if w == 412:
            # 12. ML Recommendation Engine UI integration
            rec_events = []
            ml_feed = {
                'hero': {**movies[1], '_match': 96, '_badge': '96% · ★8.5'},
                'rails': [
                    {'id': 'top_picks', 'title': 'Top picks for you', 'subtitle': 'Tuned for your taste: Telugu · Action', 'type': 'movie',
                     'items': [{**movies[0], '_match': 95, '_badge': '95% · ★7.8'}, {**movies[2], '_match': 91, '_badge': '91% · ★8.3'}]},
                    {'id': 'new_acclaimed', 'title': 'New & acclaimed', 'subtitle': 'Verified releases · ★6.4+ only', 'type': 'movie',
                     'items': [{**movies[3], '_badge': 'New · ★8.1'}]},
                    {'id': 'because_watched', 'title': 'Because you watched Sita Ramam', 'subtitle': 'Matched by genre, cast & director', 'type': 'movie',
                     'items': [{**movies[4], '_match': 93, '_badge': '93% · ★8.0'}]},
                    {'id': 'watch_free', 'title': 'Watch free now', 'subtitle': '', 'type': 'movie', 'items': [movies[5]]},
                    {'id': 'shows', 'title': 'Shows', 'subtitle': '', 'type': 'series', 'items': []},
                ],
                'languageOrder': ['Telugu', 'Hindi', 'Tamil', 'Malayalam', 'English']
            }
            page.route('**/recommendations*', lambda r: r.fulfill(json=ml_feed))
            page.route('**/similar*', lambda r: r.fulfill(json=[{**movies[6], '_match': 92, '_badge': '92% · ★8.2'}]))
            page.route('**/rec/event*', lambda r: (rec_events.append(r.request.url), r.fulfill(body='ok')))
            page.reload()
            page.locator('h2', has_text='Top picks for you').wait_for(timeout=3000)
            assert page.locator('h2', has_text='New & acclaimed').count() == 1
            assert page.locator('h2', has_text='Because you watched Sita Ramam').count() == 1
            assert '96% Match' in page.locator('.hero .meta').inner_text()
            page.locator('section .poster').first.click()
            page.locator('.similar-host h2', has_text='More like this').wait_for(timeout=3000)
            assert page.locator('.similar-host .poster').count() == 1
            original_title = page.locator('aside h1').inner_text()
            page.locator('.similar-host .poster').first.click()
            assert page.locator('aside h1').inner_text() == movies[6]['name']
            page.evaluate('goBack()')
            assert page.locator('aside h1').inner_text() == original_title
            page.locator('aside button', has_text='Not for me').click()
            page.wait_for_timeout(400)
            assert any('action=dismiss' in u for u in rec_events), rec_events

            # Search Related-to rail and click-driven search event
            page.route('**/similar*', lambda r: r.fulfill(json={
                'similar': [{**movies[6], '_match': 92, '_badge': '92% · ★8.2'}],
                'explore': [{**movies[5], '_badge': 'Discover · ★8.1'}],
                'exploreTitle': 'Explore more Telugu Action'
            }))
            page.locator('nav button', has_text='Search').click()
            search_box = page.get_by_placeholder('Search movies, shows & anime')
            search_box.fill('RRR')
            page.locator('main .similar-host h2', has_text='Related to RRR').wait_for(timeout=3000)
            assert page.locator('main .similar-host .sim-refresh', has_text='Fresh picks').count() == 1
            assert page.locator('main .similar-host h2', has_text='Explore more Telugu Action').count() == 1
            page.locator('main .grid .poster').first.click()
            page.wait_for_timeout(200)
            assert any('action=search' in u for u in rec_events), rec_events
            page.evaluate('goBack()')

        assert not errors, errors
        print(f'{w}x{h} passed')
        ctx.close()
    browser.close()
