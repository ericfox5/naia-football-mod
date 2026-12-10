# NAIA Football: writes divisions/naiax138 (config + data tables) and the slot keep-files in the roster root.
#   python -I make-division.py
# Additive only: creates divisions/naiax138; touches no other division. Re-run after editing master-teams.csv.
import csv, json, os, shutil
REPO = '${REPO}'; SCR = '${NAIA_WORK}'; ROOT = SCR + '/Rosters/naia-2026'
D3X = '${DESKTOP}/FCS/Rosters/d3x-2026/control'
KEY = 'naiax138'; OUT = f'{REPO}/divisions/{KEY}'; os.makedirs(OUT + '/data', exist_ok=True); os.makedirs(ROOT + '/control-keep', exist_ok=True)
teams = list(csv.DictReader(open(SCR + '/tools/master-teams.csv', encoding='utf8')))
base = json.load(open(f'{REPO}/divisions/d2x/division.json', encoding='utf8'))

CONFS = [  # strength order (2026 playoff field and final poll): art follows it
 ('FRON', 'Frontier Conference', 'Frontier', 'FRONTIER', 'frontier'),
 ('HEART', 'Heart of America Athletic Conference', 'Heart of America', 'HEART', 'heart'),
 ('GPAC', 'Great Plains Athletic Conference', 'GPAC', 'GPAC', 'gpac'),
 ('MSFA', 'Mid-States Football Association', 'Mid-States', 'MSFA', 'msfa'),
 ('SUN', 'The Sun Conference', 'Sun Conference', 'SUN', 'sun'),
 ('KCAC', 'Kansas Collegiate Athletic Conference', 'KCAC', 'KCAC', 'kcac'),
 ('MSC', 'Mid-South Conference', 'Mid-South', 'MSC', 'msc'),
 ('SAC', 'Sooner Athletic Conference', 'Sooner', 'SOONER', 'sac'),
 ('AAC', 'Appalachian Athletic Conference', 'Appalachian', 'AAC', 'aac'),
]
d = {'key': KEY,
 'about': 'NAIA Football: every NAIA football program of the 2026 season (96) plus the seven programs that start in 2027 (Eric, 2026-12-08: 103 teams) on the 14Forever engine (138 team slots, playoff bracket). Started 2026-12-08, static build only: nothing installed, nothing published. Title id NAIA00026 (proposed; Eric has not confirmed the name or the id). 35 of the 138 slots hold no team (Open Slot rows on the Independents slot).',
 'identity': {
  'titleId': 'NAIA00026', 'title': 'NAIA Football', 'wordLong': 'NAIA', 'wordShort': 'NAIA', 'wordSentence': 'NAIA',
  'nationalTitle': 'NAIA National Championship', 'teamClassText': 'NAIA Football',
  'saves': {'control': 'NAIACTL', 'roster': 'NAIAFB138', 'rosterListName': 'NAIA138'},
  'dlcPrefix': 'NAIA_DLC_', 'backupTag': 'bak-naia', 'installerExe': 'NAIA-Football-Installer.exe', 'installerBundle': 'naia-installer.cjs',
  'dataFolder': 'NAIA-Football-data', 'dataZip': 'NAIA-Football-data.zip', 'repo': 'naia-football-mod', 'toolName': 'ncaa-14-naia-mod',
  'leagueTool': 'naia-league', 'introFile': 'naia_intro', 'uniformYear': '2032',
  'ps3': {'about': 'The real-PS3 (HEN/CFW) installer; see divisions/d3/division.json. NAIADATA1 is new (NAIA Football has not run on a PS3).', 'dataName': 'NAIADATA1', 'installerExe': 'NAIA-Football-PS3-Installer.exe', 'installerBundle': 'naia-ps3-installer.cjs'}},
 'install': {
  'about': 'The wizard installer\'s engine build (installer/src/engine.ts, tools/engine/build-pack.mjs; same shape as divisions/d2x160). NOT BUILDABLE YET: copy.disc is the working game copy the delta reproduces and it does not exist until the RPCS3 phase (HANDOFF-naia.md, plan step 1). eboot: the staged program. repairSaves.rows: the coach-table size of the template (600 at 138 teams, as FCS 2.0).',
  'base': 'NCAA Football 14 (BLUS31159) with update 1.02, with or without mods',
  'identity': {'titleId': 'NAIA00026', 'title': 'NAIA Football'}, 'dataName': 'NAIA-Football-data',
  'credits': ['NAIA Football is made by Eric Fox. Game engine: 14Forever by Fang, used and shared with his permission; 14Forever is built on College Football Revamped.',
              'Not affiliated with or endorsed by the NAIA, its conferences or its member schools.',
              'Title lettering: Alfa Slab One by JM Sole (SIL Open Font License).'],
  'copy': {'disc': '${HOME}/Games/NAIA Football 138/NAIA Football 138', 'hdd': '${RPCS3_ROOT}/dev_hdd0/game/NAIA00026',
           'hddInclude': ['PARAM.SFO', 'ICON0.PNG', 'PIC1.PNG', 'PS3LOGO.DAT', 'TROPDIR', 'USRDIR/EBOOT.BIN', 'USRDIR/exp138_recruit_names.bin', 'USRDIR/DLC'],
           'saves': ['${RPCS3_ROOT}/dev_hdd0/home/00000001/savedata/NAIA00026-ROSTER-NAIAFB138']},
  'eboot': '${NAIA_WORK}/engine/naia-138-c1.elf', 'repairSaves': {'rows': 600}},
 'paths': {
  'about': 'Roster root, base and every build folder are on ${NAIA_WORK} (new folders only). gameCopy is the future test copy (does not exist yet: the league tools then read the base game archives, a pristine copy of 14Forever\'s qkl_boot/qkl_misc).',
  'roster': '${NAIA_WORK}/Rosters/naia-2026', 'simProject': '${DESKTOP}/football-sim-project',
  'build': {'uniforms': '.build/uniforms', 'uniformsRun': '${NAIA_WORK}/build/uniforms/run', 'archiveXml': '${NAIA_WORK}/build/uniforms/archive-xml',
            'ported': '${NAIA_WORK}/build/ported', 'fields': '${NAIA_WORK}/build/fields', 'conference': '${NAIA_WORK}/build/conference',
            'frontend': '${NAIA_WORK}/build/frontend', 'trophies': '${NAIA_WORK}/build/trophies'},
  'gameCopy': '${HOME}/Games/NAIA Football 138/NAIA Football 138', 'rpcs3': '${RPCS3_ROOT}',
  'baseGame': '${NAIA_WORK}/Rosters/naia-2026/base/game', 'modDrop': base['paths']['modDrop'],
  'baseSave': '${NAIA_WORK}/Rosters/naia-2026/base/BLUS31159-ROSTER-F138BASE', 'researchSaves': base['paths']['researchSaves']},
 'files': {'about': 'File names inside the roster folder.', 'teams': 'research/naia-teams-locked.csv', 'uniformResearch': 'research/naia-uniforms.csv',
           'logos': 'research/naia-logos.csv', 'hosts': 'config/naia_hosts.csv', 'generatedUniforms': 'naia-uniforms.csv', 'conferenceLogos': 'logos/conf'},
 'conferences': [{'key': k, 'name': n, 'cnam': c, 'short': s, 'logo': l} for k, n, c, s, l in CONFS],
 'conferenceOrderNote': 'Order = 2026 strength by playoff field and final poll (Frontier and Heart each had two top-eight teams). No Massey table: masseyratings.com refused scripted access on 2026-12-08 (HTTP 403), and it was not routed around.',
 'conferencePatchMode': 'ink',
 'atLarge': {'about': 'Faulkner and Andrew (2026 independents; both join the Appalachian Athletic Conference in 2027) and the 2027 programs with no football league announced.', 'key': 'IND', 'name': 'Independent', 'cnam': 'Independents', 'short': 'IND', 'label': 'Independents', 'cardTitle': 'Independents', 'cardWord': 'INDEPENDENT', 'logoWord': 'INDEPENDENTS'},
 'layouts': {'default': 'slots12', 'slots12': {
  'note': '103 teams (2026-12-08; 96 of 2026 plus the seven 2027 programs). The dynasty template ties bowls to all 12 conference slots, so all 12 are used: 11 for the nine real leagues plus Independents. The real playoff gives 13 automatic bids, one per league or division; the engine gives a bid per conference slot, so the Frontier and the Heart are each seated as two slots (East/West, North/South: 11 bid units instead of 9). KCAC (Bissell/Kessinger) and the Mid-States (Mideast/Midwest) keep one slot with their two real divisions, the slots where two-division play is proven (CGID 0 and 11 as in Division III). Independents (CGID 5): Faulkner, Andrew, the 2027 programs without an announced football league (Manchester, Stillman, Wilberforce) and the 35 Open Slot rows.',
  'cgidNote': ' (CGID 5 is the template\'s Independents slot, CGID 14 its WAC slot)',
  'risks': ['35 Open Slot rows on CGID 5 with the five independents (40 teams in Independents): D3-230 has 41 there, static only; nothing booted.',
            'KCAC and Mid-States divisions play a week-16 title game in the engine; the real leagues do not (each division has its own automatic bid).',
            'CGID 14 (Appalachian): in D2-160 the stock game cancelled the title game of the conference on CGID 14 (cause unknown); the Appalachian has no title game, so only the automatic bid of that slot is at stake.',
            'Frontier East/West and Heart North/South as separate slots: their real cross-division games are scheduled as non-conference games.'],
  'slots': [
   {'cgid': 0, 'members': [{'key': 'KCAC', 'division': 'Bissell', 'dgid': 6}, {'key': 'KCAC', 'division': 'Kessinger', 'dgid': 7}], 'style': 'EvenDivsNoProtectedRivalsStyle'},
   {'cgid': 1, 'members': [{'key': 'GPAC'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 2, 'members': [{'key': 'SAC'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 3, 'members': [{'key': 'SUN'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 4, 'cnam': 'Heart North', 'members': [{'key': 'HEART', 'division': 'North'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 5, 'members': [{'key': 'IND'}], 'style': ''},
   {'cgid': 7, 'cnam': 'Heart South', 'members': [{'key': 'HEART', 'division': 'South'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 9, 'cnam': 'Frontier East', 'members': [{'key': 'FRON', 'division': 'East'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 10, 'cnam': 'Frontier West', 'members': [{'key': 'FRON', 'division': 'West'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 11, 'members': [{'key': 'MSFA', 'division': 'Mideast', 'dgid': 4}, {'key': 'MSFA', 'division': 'Midwest', 'dgid': 5}], 'style': 'EvenDivsNoProtectedRivalsStyle'},
   {'cgid': 13, 'members': [{'key': 'MSC'}], 'style': 'NoDivsAllConfOppsPlayedStyle'},
   {'cgid': 14, 'members': [{'key': 'AAC'}], 'style': 'NoDivsAllConfOppsPlayedStyle'}]}},
 'unusedSlots': {'about': 'The 138-slot engine needs every slot filled; NAIA has 103 programs in this build, so 35 slots become Open Slot rows on the Independents slot: no schedule, ranked last, last in the menu order. Hiding them from team lists is unproven (divisions/README.md).',
                 'treatment': 'filler', 'cgid': 5, 'name': 'Open Slot', 'abbr': 'OS', 'nickname': 'Open', 'primary': '#555555', 'secondary': '#FFFFFF'},
 'sources': {'about': 'NAIA is not on ncaa.com; statsHub is unused. Strength = 2026 results model (tools/make-strength.py), not Massey. Poll: the NAIA Football Coaches\' Top 25.', 'statsHub': '', 'masseyId': 0, 'pollColumns': ['naia_rank'], 'pollRankBy': ['naia_rank'], 'pollNames': 'NAIA Coaches\' Top 25'},
 'ratings': {'about': 'Rating scale of the roster build (Eric 2026-12-08: similar to the Division III scale, the best NAIA schools closer to the Division II scale). Base and span are those of Division III; the roster build stretches the team strength of the ranked programs (naia_strength.py: above 62 of 100 up to 121), so the best team has the base of a strong Division II team. Caps sit between the two divisions.',
             'base': 58.0, 'span': 14.0, 'softCeil': 82.0, 'softKeep': 0.64, 'backupCap': 73, 'freshCap': [65, 69], 'leaderFloor': [82, 79, 76], 'tierCut': [18, 74],
             'tier': {'high': [[90, 1], [83, 6]], 'avg': [[85, 1], [78, 8]], 'low': [[82, 1], [75, 5]]}},
 'payload': {'about': 'What installer/gather.mjs adds to the payload beyond the tools\' outputs. No ported teams.', 'logos': {'scorebug': True}, 'conference': {'shared': 'combined'}, 'frontend': {'hold': []}, 'side': ['uniforms', 'fields']},
 'fieldSamples': ['College of Idaho', 'St. Thomas (FL)', 'Benedictine (KS)', 'Morningside', 'Montana Tech', 'Marian (IN)', 'Indiana Wesleyan', 'Grand View', 'Lindsey Wilson', 'Southwestern (KS)', 'Louisiana Christian', 'Reinhardt'],
 'frontend': {'about': 'Art choices of the front end (proposal). Featured banners: the 16 best teams by strength. Title stickers: the two top-ranked teams of 2026. Menu tiles: eight ranked teams from eight leagues.',
              'titleStickers': [{'team': 'College of Idaho', 'size': 215, 'angle': -7}, {'team': 'St. Thomas (FL)', 'size': 185, 'angle': 8}],
              'menuTiles': {'100': 'College of Idaho', '101': 'St. Thomas (FL)', '103': 'Benedictine (KS)', '104': 'Morningside', '105': 'Marian (IN)', '106': 'Lindsey Wilson', '107': 'Southwestern (KS)', '108': 'Louisiana Christian'},
              'introTilesPerRow': 5, 'introQuality': 32, 'newsGridColumns': 5},
 'engine': {'about': '14Forever by Fang (used with permission), 138 team slots as he built it. NAIA uses 103 of the 126 original slots (TGID 2..107 without the five slots whose field id is a spare in Division III); each keeps the slot code, stadium row and field id that slot has in the Division III 138 build (keepSlots / keepFields, proven in game there). The 12 added slots (TGID 116..127) hold Open Slot rows.',
            'teams': 138, 'keepSlots': '${NAIA_WORK}/Rosters/naia-2026/control-keep/slots-keep.csv', 'keepFields': '${NAIA_WORK}/Rosters/naia-2026/control-keep/fields-keep.csv', 'retiredStadiums': [259, 258, 184, 257]},
}
json.dump(d, open(OUT + '/division.json', 'w', encoding='utf8'), indent=2, ensure_ascii=False)

# ---- data tables
w = lambda name, head, rows, comment='': open(f'{OUT}/data/{name}.csv', 'w', encoding='utf8', newline='').write((comment + '\n' if comment else '') + head + '\n' + ''.join(','.join('"%s"' % x if ',' in str(x) else str(x) for x in r) + '\n' for r in rows))
w('abbreviations', 'team,abbr', [(t['team'], t['abbr']) for t in teams], '# TEAM.TSNA, 2-4 characters, each used once. First pass 2026-12-08 (school usage where known): review.')
REG = {'Montana': 'NW', 'North Dakota': 'NW', 'South Dakota': 'NW', 'Idaho': 'NW', 'Oregon': 'NW', 'Nebraska': 'NW', 'Iowa': 'NW', 'California': 'SW', 'Arizona': 'SW', 'Kansas': 'SW', 'Oklahoma': 'SW', 'Texas': 'SW', 'Arkansas': 'SW', 'Louisiana': 'SW',
       'Missouri': 'MW', 'Illinois': 'MW', 'Indiana': 'MW', 'Michigan': 'NE', 'Ohio': 'NE', 'Kentucky': 'NE', 'Tennessee': 'SE', 'Georgia': 'SE', 'Florida': 'SE', 'Alabama': 'SE', 'Virginia': 'NE'}
w('state-regions', 'state,region', sorted(REG.items()), '# State -> region of the high-school stadium models (NE, MW, NW, SE, SW). States shared with Division II/III keep their region there; new: Montana, Idaho (NW), California, Arizona, Louisiana (SW). No NAIA program is in the Northeast, so Ohio, Michigan, Kentucky and Virginia take the Northeast models (the league check wants all 11 models in use).')
w('short-names', 'team,field,value', [
 ('Saint Mary-of-the-Woods', 'TDNA', 'St. Mary-of-the-Woods'), ('Oklahoma Panhandle State', 'TDNA', 'Okla. Panhandle State'),
 ('Saint Mary-of-the-Woods', 'TLNA', 'SMWC'), ('Oklahoma Panhandle State', 'TLNA', 'Okla. Panhandle'), ('Union Commonwealth', 'TLNA', 'Union (KY)'), ('Kentucky Christian', 'TLNA', 'Kentucky Chr.'),
 ('MidAmerica Nazarene', 'TLNA', 'MidAmerica Naz.'), ('Saint Francis (IN)', 'TLNA', 'St. Francis (IN)'), ('Louisiana Christian', 'TLNA', 'Louisiana Chr.'), ('Webber International', 'TLNA', 'Webber Intl.'), ('Calumet St. Joseph', 'TLNA', 'Calumet'), ('Our Lady of the Lake', 'TLNA', 'OLLU')],
 '# Shorter forms for names longer than their field: TDNA holds 22 bytes, TLNA 17. First pass 2026-12-08: review.')
w('end-zone', 'kind,key,text', [
 ('school', 'Saint Mary-of-the-Woods', 'THE WOODS'), ('school', 'Oklahoma Panhandle State', 'PANHANDLE STATE'), ('school', 'Union Commonwealth', 'UNION'), ('school', 'Kentucky Christian', 'KCU'),
 ('school', 'MidAmerica Nazarene', 'MIDAMERICA'), ('school', 'Saint Francis (IN)', 'SAINT FRANCIS'), ('school', 'St. Francis (IL)', 'ST. FRANCIS'), ('school', 'Louisiana Christian', 'LCU'), ('school', 'Webber International', 'WEBBER'),
 ('school', 'Georgetown (KY)', 'GEORGETOWN'), ('school', 'Cumberland (TN)', 'CUMBERLAND'), ('school', 'Cumberlands (KY)', 'CUMBERLANDS'), ('school', 'Bethel (TN)', 'BETHEL'), ('school', 'Bethel (KS)', 'BETHEL'), ('school', 'Bethany (KS)', 'BETHANY'),
 ('school', 'Carroll (MT)', 'CARROLL'), ('school', 'Simpson (CA)', 'SIMPSON'), ('school', 'Northwestern (IA)', 'NORTHWESTERN'), ('school', 'Concordia (NE)', 'CONCORDIA'), ('school', 'Benedictine (KS)', 'BENEDICTINE'),
 ('school', 'Southwestern (KS)', 'SOUTHWESTERN'), ('school', 'Saint Mary (KS)', 'SAINT MARY'), ('school', 'Ottawa (KS)', 'OTTAWA'), ('school', 'Marian (IN)', 'MARIAN'), ('school', 'St. Thomas (FL)', 'ST. THOMAS'),
 ('school', 'MSU-Northern', 'MSU-NORTHERN'), ('school', 'Valley City State', 'VALLEY CITY'), ('school', 'College of Idaho', 'YOTES'), ('school', 'Florida Memorial', 'FLA MEMORIAL'), ('school', 'Arizona Christian', 'ACU'),
 ('school', 'Central Methodist', 'CMU'), ('school', 'Arkansas Baptist', 'ABC'), ('school', 'Calumet St. Joseph', 'CALUMET'), ('school', 'Our Lady of the Lake', 'OLLU'), ('school', 'Bismarck State', 'BISMARCK STATE'), ('school', 'Missouri Baptist', 'MOBAP'), ('school', 'Indiana Wesleyan', 'IWU'), ('school', 'Olivet Nazarene', 'OLIVET'), ('nickname', "Battlin' Bears", 'BATTLIN BEARS'), ('nickname', 'Fighting Saints', 'SAINTS'), ('nickname', 'Fighting Tigers', 'TIGERS')],
 '# End zone words where the plain upper-case name does not fit (15 characters) or reads badly. First pass 2026-12-08: review against the real end zones in research stadium notes.')
w('stadium-names', 'team,stadium', [('Dickinson State', 'Biesiot Activities Center'), ('Olivet Nazarene', 'Ward Field'), ('Calumet St. Joseph', 'Jeff Cain Stadium')],
 '# Stadium names set by hand where the researched name does not fit STAD.SNAM (39 characters). Review.')
shutil.copy(f'{REPO}/divisions/d3x/data/spare-fields.csv', f'{OUT}/data/spare-fields.csv')

# ---- keep-files: the engine slots NAIA teams sit on (slot code, stadium row and field id as in the D3 138 build)
slots = {int(r['tgid']): r for r in csv.DictReader(open(D3X + '/slots.csv', encoding='utf8'))}
stad = {int(r['tgid']): r for r in csv.DictReader(open(D3X + '/stadiums/stadiums.csv', encoding='utf8'))}
SKIP = {'East Texas Baptist', 'Bowdoin', 'Bethel', 'Olivet', 'DePauw'}
free = [t for t in sorted(slots) if t <= 115 and slots[t]['team'] not in SKIP]
# slot order of the layout: conference slot by slot, division by division, teams in master order
order = [('KCAC', 'Bissell'), ('KCAC', 'Kessinger'), ('GPAC', ''), ('SAC', ''), ('SUN', ''), ('HEART', 'North'), ('IND', ''), ('HEART', 'South'), ('FRON', 'East'), ('FRON', 'West'), ('MSFA', 'Mideast'), ('MSFA', 'Midwest'), ('MSC', ''), ('AAC', '')]
keyof = {n: k for k, n, *_ in CONFS}; keyof['Independent'] = 'IND'
rows = []
for k, dv in order:
    for t in teams:
        if keyof[t['conference']] == k and (dv == '' or t['division'] == dv): rows.append(t)
assert len(rows) == len(teams) == 103
with open(ROOT + '/control-keep/slots-keep.csv', 'w', encoding='utf8', newline='') as f, open(ROOT + '/control-keep/fields-keep.csv', 'w', encoding='utf8', newline='') as g:
    a = csv.writer(f); b = csv.writer(g); a.writerow(['team', 'tgid', 'csat', 'd3_138_team']); b.writerow(['team', 'FLID', 'sgid', 'd3_138_team'])
    assert len(free) >= len(rows)
    for t, tg in zip(rows, free):
        a.writerow([t['team'], tg, slots[tg]['csat'], slots[tg]['team']]); b.writerow([t['team'], stad[tg]['FLID'], stad[tg]['sgid'], slots[tg]['team']])
print('division written:', OUT, '| slots', free[0], '..', free[len(rows) - 1], '| unused old slots', len(free) - len(rows) + len([t for t in slots if t > 115]))
