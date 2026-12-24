"""Offline regression suite. Run with Playwright and Chromium installed."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, shutil
from datetime import date, timedelta

assets = Path(__file__).resolve().parents[1] / 'assets'
movies = json.loads((assets / 'catalog.json').read_text())
assert len(set(m['lang'] for m in movies)) == 13
assert all((assets / m['poster']).is_file() for m in movies)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
    for w, scale in [(960, 2), (1280, 1), (1920, 1), (3840, 1)]:
        page = browser.new_page(viewport=dict(width=w, height=w * 9 // 16), device_scale_factor=scale)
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
            elif path.startswith('similar?'):
                r.fulfill(json={
                    'similar': [
                        {'id': 'tt9000001', 'name': 'Kaithi', 'releaseInfo': '2019', 'type': 'movie', 'genres': ['Action', 'Thriller'], 'description': 'A recently released prisoner races against time.'},
                        {'id': 'tt9000002', 'name': 'Leo', 'releaseInfo': '2023', 'type': 'movie', 'genres': ['Action', 'Drama'], 'description': 'A mild-mannered cafe owner is pulled back into violence.'},
                    ],
                    'exploreTitle': 'Explore new Action & Drama',
                    'explore': [
                        {'id': 'tt9000003', 'name': 'Dune: Part Two', 'releaseInfo': '2024', 'type': 'movie', 'genres': ['Sci-Fi', 'Adventure'], 'description': 'Paul Atreides unites with the Fremen on Arrakis.'},
                        {'id': 'tt9000004', 'name': 'Past Lives', 'releaseInfo': '2023', 'type': 'movie', 'genres': ['Drama', 'Romance'], 'description': 'Two childhood sweethearts reunite after two decades apart.'},
                    ],
                })
            elif path.startswith(('check?', 'measure?')):
                probes.append(path)
                r.abort()
            else:
                r.abort()

        page.route('**/*', route)
        page.goto('https://movies.freedooom.invalid/')
        intercept = """() => {
            window.visits=[]
            window.audioChanges=[]
            openSite=(...args)=>visits.push(args)
            notifyAudio=lang=>audioChanges.push(lang)
        }"""
        page.evaluate(intercept)
        page.wait_for_selector('.play')

        def keys(*seq):
            for key in seq:
                page.keyboard.press(key)

        def focus():
            return page.locator(':focus').inner_text()

        # 1. Play-first Hero & Home rails (Watch free now, Indian cinema, Shows, Anime)
        assert 'Play' in focus()
        assert page.locator('h2', has_text='Watch free now').count() == 1
        assert page.locator('h2', has_text='Shows').count() == 1
        assert page.locator('h2', has_text='Anime').count() == 1
        loaded_fonts = page.evaluate("() => document.fonts.ready.then(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family))")
        assert any('Plus Jakarta Sans' in f for f in loaded_fonts), loaded_fonts
        assert any('Inter' in f for f in loaded_fonts), loaded_fonts

        # The header is reachable in both directions, including the profile menu.
        keys('ArrowUp', 'ArrowLeft', 'ArrowLeft')
        assert page.locator('header .profile:focus').count() == 1
        keys('Enter')
        assert page.get_by_role('dialog', name='My Melora Movies').is_visible()
        keys('Escape', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'Enter')
        assert page.locator('aside h1').inner_text() == 'RRR'
        heights = page.evaluate("""() => ({
            nav: document.querySelector('header button.current').getBoundingClientRect().height,
            play: document.querySelector('aside > .row .play').getBoundingClientRect().height,
            save: document.querySelector('aside > .row .save').getBoundingClientRect().height,
            audio: document.querySelector('aside .tools .lang').getBoundingClientRect().height,
        })""")
        assert heights['play'] >= heights['save'] > heights['audio'], heights
        assert heights['play'] > heights['nav'], heights
        keys('ArrowDown', 'Enter')
        choices = page.get_by_role('dialog', name='Preferred audio')
        assert choices.is_visible()
        assert choices.get_by_role('radio').count() == 17
        assert focus() == 'Original (Telugu)'
        keys('ArrowDown', 'ArrowDown', 'ArrowDown')
        assert focus() == 'Hindi'
        assert choices.locator('[aria-checked=true]').inner_text() == 'Original (Telugu)'
        assert page.evaluate("prefLang === 'Original' && localStorage.prefLang === 'Original'")
        keys('Escape')
        assert page.locator('aside .lang:focus').count() == 1
        assert page.evaluate("prefLang === 'Original' && audioChanges.length === 0")
        keys('Enter', 'End')
        assert focus() == 'Italian' and choices.locator('footer div').inner_text() == '17 of 17'
        keys('Enter')
        assert not choices.is_visible()
        assert page.evaluate("prefLang === 'Italian' && localStorage.prefLang === 'Italian'")
        keys('Enter')
        assert focus() == 'Italian'
        keys('Home', 'Enter', 'Escape')
        assert page.evaluate("prefLang === 'Original'")
        assert page.evaluate("audioChanges") == ['Italian', 'Original']
        assert page.locator('.hero .info:focus').count() == 1

        # The focused cover gets a full-width preview and survives a visit to detail.
        keys('ArrowDown', 'ArrowRight')
        assert page.locator('.strip .spot:focus').count() == 1
        selected = page.locator('.spot').get_attribute('aria-label')
        keys('Enter', 'Escape')
        assert page.locator('.spot:focus').get_attribute('aria-label') == selected
        keys('ArrowDown', 'ArrowUp')
        assert page.locator('.spot:focus').get_attribute('aria-label') == selected
        keys('Escape')
        assert page.locator('.hero .play:focus').count() == 1

        # Open a movie from Indian cinema rail, save to My list, and check Play-first detail (no source/provider picker shown!)
        page.get_by_role('button', name='Vikram 2022').first.click()
        assert page.locator('aside').is_visible()
        assert page.locator('aside h1').inner_text() == 'Vikram'
        assert page.locator('aside .sources').count() == 0
        assert page.locator('aside .change').count() == 0
        # Verify "More like this" & "Explore new Action & Drama" expanded banner fits fully inside the viewport
        page.locator('aside .similar-sub .poster').first.wait_for(timeout=3000)
        page.locator('aside .similar-group .poster').first.focus()
        assert page.locator('aside .similar-group .synopsis').count() == 1
        assert page.locator('aside .similar-sub .synopsis').count() == 0
        page.locator('aside .similar-sub .poster').first.focus()
        spot_box = page.locator('aside .similar-sub .poster.spot').bounding_box()
        syn_box = page.locator('aside .similar-sub .synopsis').bounding_box()
        vh = w * 9 // 16
        assert spot_box and spot_box['y'] >= 0 and spot_box['y'] + spot_box['height'] <= vh, (spot_box, vh)
        assert syn_box and syn_box['y'] + syn_box['height'] <= vh, (syn_box, vh)
        page.locator('aside .play').focus()
        keys('ArrowRight', 'Enter')
        assert 'In my list' in focus()
        page.evaluate('goBack()')

        # 2. Languages -> Telugu offline selection + Back focus restore
        page.locator('header button', has_text='Languages').click()
        assert focus() == 'Telugu', focus()
        keys('Enter')
        page.wait_for_selector('text=Offline selection')
        assert page.locator('.grid button').count() == 7
        page.evaluate('goBack()')
        assert focus() == 'Telugu'
        page.evaluate('goBack()')
        assert page.locator('.hero').count() == 1 and not page.locator('.grid').count()

        # 3. My list -> Play goes directly to Auto (direct backend resolver)
        page.locator('header button', has_text='My list').click()
        assert page.locator('main .poster').count() == 1
        keys('Enter', 'Enter')
        assert page.evaluate('visits.length===1 && visits[0][0]==="Auto" && visits[0][2]==="Vikram"')
        page.evaluate('restoreSource()')
        assert 'Play' in focus()
        page.evaluate('goBack()')

        # 4. Combined Search (Movies + Shows + Anime)
        page.locator('header button', has_text='Search').click()
        page.locator('input').fill('Gangs of Wasseypur: Part 2')
        assert page.locator('.grid .poster').first.evaluate("b => progressKey(b.movie)") == 'movie:tt1954470:part2'
        page.locator('input').fill('One Piece')
        page.wait_for_selector('text=Search offline')
        # Must show BOTH One Piece (1999 anime) AND One Piece (Live Action, 2023) without colliding!
        assert page.locator('.grid .poster').count() == 2
        keys('ArrowDown')
        assert page.locator('.grid .poster:first-child:focus').count() == 1

        if w == 1920:
            # 5. Series Detail Screen: Season tabs, separate Specials tab, skipping recaps/specials/future in Next Episode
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
            keys('ArrowDown', 'ArrowDown')
            assert focus() == 'Season 1', focus()
            keys('ArrowDown')
            assert 'I am Luffy!' in focus()
            keys('ArrowUp')
            assert focus() == 'Season 1'
            # Playing S1 E1 must compute Next Episode = S1 E3 (skipping S1 E2 Recap and S0 Specials and S2 Future!)
            page.locator('aside .play').click()
            last_visit = page.evaluate('visits[visits.length - 1]')
            assert last_visit[0] == 'Auto' and last_visit[3]['type'] == 'series'
            assert last_visit[3]['season'] == 1 and last_visit[3]['episode'] == 1
            assert last_visit[3]['nextSeason'] == 1 and last_visit[3]['nextEpisode'] == 3, last_visit[3]
            page.evaluate('goBack()')

            # Regional Wikipedia release batch test. Use a month that is already on OTT;
            # early in the year the page falls back to the previous year's list.
            released = date.today() - timedelta(days=70)
            year = released.year
            month = released.strftime('%B')
            rows = ''.join(f'<tr><td>{month[0]}<br/>{month[1:]}</td><td>{i+1}</td><td><i>Film{i}</i></td></tr>' for i in range(13))
            page.route('**/releases?*', lambda r: r.fulfill(body=rows))

            def results(r):
                name = r.request.url.split('search=')[-1].split('.')[0]
                r.fulfill(json={'metas': [dict(name=name, id='tt12345'+name[4:].zfill(2),
                    releaseInfo=year if name in ('Film12','Film0') else year - 1)]})

            page.route('**/search=Film*.json', results)
            page.locator('header button', has_text='Languages').click()
            page.get_by_role('button', name='Telugu', exact=True).click()
            more = page.get_by_role('button', name='Load more')
            more.wait_for(timeout=3000)
            assert page.locator('.grid button').count() == 1
            assert page.locator('.grid button').first.get_attribute('aria-label') == f'Film12 {year}'
            more.click()
            page.get_by_role('button', name=f'Film0 {year}').wait_for(timeout=3000)
            assert page.locator('.grid button').count() == 2
            assert not more.is_visible()
            page.evaluate('goBack();goBack()')
        else:
            page.evaluate('goBack()')

        # 6. Hero Play + clean retry feedback (no source/provider picker shown!) + Back focus restore
        page.locator('.hero .play').click()
        assert page.evaluate('visits[visits.length-1][0]==="Auto" && visits[visits.length-1][2]==="RRR"')
        page.evaluate('restoreSource(true)')
        assert 'Play' in focus() and 'try again' in page.locator('aside small').inner_text()
        assert 'Direct backends' not in page.locator('aside small').inner_text()
        assert page.locator('aside .sources').count() == 0
        page.evaluate('restoreSource();goBack()')

        # 7. Leaving details before async IMDb lookup resolves must NEVER launch playback
        visits_before = page.evaluate('visits.length')
        page.evaluate("""() => {
          const original=get
          get=()=>new Promise(resolve=>window.finish=()=>resolve({meta:{moviedb_id:603}}))
          openMovie({id:'tt0133093',name:'The Matrix'},true)
          goBack();finish();get=original
        }""")
        assert page.evaluate('visits.length') == visits_before and not probes

        # 8. FMHY Providers directory stays manual & filterable
        page.locator('header button', has_text='Providers').click()
        page.locator('.entries button').first.wait_for()
        assert page.locator('.entries button').count() == 12
        page.get_by_role('button', name='Next', exact=True).click()
        assert page.locator('.directory output').inner_text().startswith('13')
        page.get_by_placeholder('Find a site').fill('arrowtv.net')
        assert page.locator('.entries button').count() == 1
        assert '18/18' in page.locator('.entries button').inner_text()
        page.get_by_placeholder('Find a site').fill('not-a-provider')
        assert 'No sites' in page.locator('.directory output').inner_text()

        # 9. Self-contained progress persists across restart for direct movies, search-only movies, AND isolated One Piece 1999 vs 2023 + Next Episodes!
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
        # Search-only Sita Ramam + One Piece 2023 + Sintel all appear in Continue Watching
        assert page.locator('.watching button').count() == 3
        assert 'Sita Ramam' in page.locator('.watching button').first.get_attribute('aria-label')
        # Completed One Piece 1999 S1 E12 produces Next Episodes rail with S1 E13 (isolated from 2023 live action!)
        assert page.locator('.next-eps button').count() == 1
        assert 'S1 E13' in page.locator('.next-eps button').first.inner_text()

        # Verify Sintel resume & clearing progress restores focus cleanly
        page.locator('.watching button[aria-label="Sintel 2010"]').click()
        assert page.locator('aside .restart').is_visible()
        assert page.locator('aside .play').inner_text() == 'Resume 2:07'
        page.evaluate('nativeProgress("tt1727587",141);goBack()')
        assert page.locator('.watching button:focus').count() == 1
        page.evaluate('nativeProgress("tt1727587",0);nativeProgress("movie:tt20850406",0);nativeProgress("series:tt11737520:s1e1",0)')
        assert page.locator('.watching').count() == 0

        if w == 1920:
            # 10. ML Recommendation Engine UI integration: Top picks, New & acclaimed, Because you watched, More like this, Not for me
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
            # Open a recommended card -> verify More like this + Not for me sends dismiss signal
            page.locator('section .poster').first.click()
            page.locator('.similar-host h2', has_text='More like this').wait_for(timeout=3000)
            assert page.locator('.similar-host .poster').count() == 1
            original_title = page.locator('aside h1').inner_text()
            page.locator('.similar-host .poster').first.click()
            assert page.locator('aside h1').inner_text() == movies[6]['name']
            page.evaluate('goBack()')
            assert page.locator('aside h1').inner_text() == original_title
            page.locator('.similar-host .poster:focus').wait_for(timeout=3000)
            page.locator('aside button', has_text='Not for me').click()
            page.wait_for_timeout(400)
            assert any('action=dismiss' in u for u in rec_events), rec_events

            # Search Related-to rail, smart seed, search rec event, and non-dimmed spotlight on <section class="page">
            page.route('**/similar*', lambda r: r.fulfill(json={
                'similar': [{**movies[6], '_match': 92, '_badge': '92% · ★8.2'}],
                'explore': [{**movies[5], '_badge': 'Discover · ★8.1'}],
                'exploreTitle': 'Explore more Telugu Action'
            }))
            page.locator('header button', has_text='Search').click()
            search_box = page.get_by_placeholder('Search movies, shows & anime')
            search_box.fill('RRR')
            page.locator('main .similar-host h2', has_text='Related to RRR').wait_for(timeout=3000)
            assert page.locator('main .similar-host .sim-refresh', has_text='Fresh picks').count() == 1
            assert page.locator('main .similar-host h2', has_text='Explore more Telugu Action').count() == 1
            # Focusing a Search related poster must NOT dim the poster itself via main.has-spot>section:not(.spot-row)
            rel_tile = page.locator('main .similar-host .poster').first
            rel_tile.focus()
            page.wait_for_timeout(150)
            rel_opacity = page.evaluate("""() => {
                const el = document.querySelector('main .similar-host .poster.spot .fallback') || document.querySelector('main .similar-host .poster .fallback')
                return el ? parseFloat(getComputedStyle(el).opacity) : 1
            }""")
            assert rel_opacity > 0.8, f'Search related spotlight tile was dimmed to {rel_opacity}'
            # Clicking a search result must emit action=search immediately
            page.locator('main .grid .poster').first.click()
            page.wait_for_timeout(200)
            assert any('action=search' in u for u in rec_events), rec_events
            page.evaluate('goBack()')

        if w == 1920:
            # Streaming catalogs arrive out of order and may overlap or be unavailable.
            releases = page.evaluate("""() => Array.from({length:35},(_,i)=>({
                id:'tt70000'+String(i).padStart(2,'0'),name:'Recent '+i,type:'movie',
                releaseInfo:String(new Date().getFullYear()),
                released:new Date(Date.now()-(i+1)*86400000).toISOString()
            }))""")
            feeds = {'nfx': releases[1:][::-1], 'jhs': [releases[0],releases[1],
                dict(releases[0],id='tt9999998',released='2099-01-01'),
                dict(releases[0],id='tt9999999',released='2001-01-01')]}
            page.route('**/streaming/*',lambda r: r.fulfill(json={'metas':feeds[r.request.url.split('/')[-1]]})
                       if r.request.url.split('/')[-1] in feeds else r.abort())
            page.locator('header button', has_text='Discover').click()
            page.wait_for_selector('.page section .poster')
            assert focus() == 'Latest releases'
            keys('Enter')
            page.wait_for_selector('.grid .poster')
            assert page.locator('.grid .poster').count() == 30, (page.locator('.grid .poster').count(),page.locator('main').inner_text()[:200],errors)
            assert page.locator('.grid .poster').first.get_attribute('aria-label').startswith('Recent 0 ')
            page.get_by_text('Load more', exact=True).click()
            assert page.locator('.grid .poster').count() == 35
            assert page.evaluate("document.activeElement.movie.name") == 'Recent 30'
            assert page.evaluate("recentMovies([[{id:'tt1234567',name:'A',type:'movie',releaseInfo:2026},{id:'tt1234567',name:'A',type:'movie',released:'2026-12-31'}]],Date.parse('2026-10-01')).length") == 0
            # Year-only Indian listings stay beside their dated neighbours instead of sinking.
            order = page.evaluate("""() => recentMovies([
                [{id:'tt0000001',name:'Lead',type:'movie',releaseInfo:'2026'},
                 {id:'tt0000002',name:'Dated',type:'movie',released:'2026-11-08'},
                 {id:'tt0000003',name:'Library',type:'movie',releaseInfo:'2020'},
                 {id:'tt0000004',name:'Undated',type:'movie',releaseInfo:'2026'},
                 {id:'tt0000007',name:'Upcoming',type:'movie',releaseInfo:'2027'}],
                [{id:'tt0000005',name:'Newest',type:'movie',released:'2026-12-11'},
                 {id:'tt0000009',name:'Popular',type:'movie',releaseInfo:'2026'},
                 {id:'tt0000006',name:'Older',type:'movie',released:'2026-10-01'},
                 {id:'tt0000008',name:'Stale',type:'movie',released:'2026-01-02'},
                 {id:'tt0000004',name:'Undated',type:'movie',releaseInfo:'2026'}]
            ],Date.parse('2026-12-19'),[true,false]).map(m=>m.name)""")
            # The second catalog is ranked by popularity, so its undated title cannot borrow a date.
            assert order == ['Newest', 'Lead', 'Dated', 'Undated', 'Older', 'Popular'], order
            # Language pages leave out films that are probably still only in theaters.
            page.route('**/releases?*', lambda r: r.fulfill(body=
                '<tr><td>October</td><td>1</td><td><i>Old</i></td></tr>'
                '<tr><td>December</td><td>1</td><td><i>Mid</i></td></tr>'
                '<tr><td>December</td><td>18</td><td><i>Fresh</i></td></tr>'))
            window = page.evaluate("""async () => [
                await releaseIndex('Telugu',2026,Date.parse('2026-12-19T12:00:00Z')),
                await releaseIndex('Telugu',2026,Date.parse('2027-01-05T12:00:00Z')),
                await releaseIndex('Hindi',2026,Date.parse('2027-01-05T12:00:00Z'))]""")
            assert window == [['Old'], ['Mid', 'Old'], ['Old']], window

        assert not errors, errors
        print(w, 'passed')
        page.close()
    browser.close()
