# The division config loader for Python (the same rules as division.mjs; see divisions/README.md).
# A tool picks the division from, in this order: a --division <key> argument, the DIVISION environment variable, "d3".
#   import sys, os; sys.path.insert(0, <repo>/tools/division); from division import load_division; D = load_division()
import csv, io, json, math, os, re, sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIVISIONS_DIR = os.path.join(REPO, 'divisions')
_TOKEN = re.compile(r'\$\{([A-Z0-9_]+)\}')


def division_key(argv=None):
    argv = sys.argv if argv is None else argv
    if '--division' in argv and argv.index('--division') + 1 < len(argv):
        return argv[argv.index('--division') + 1]
    return os.environ.get('DIVISION') or 'd3'


def strip_division_arg(argv=None):
    """Takes --division <key> out of sys.argv (for tools whose argparse does not know it). The key goes to the
    DIVISION environment variable, so worker processes (multiprocessing re-imports the tool without the argument)
    load the same division."""
    argv = sys.argv if argv is None else argv
    if '--division' in argv:
        i = argv.index('--division')
        if i + 1 < len(argv): os.environ['DIVISION'] = argv[i + 1]
        del argv[i:i + 2]


def parse_csv(text):
    """Rows as dicts; lines starting with # are comments (as in tools/uniforms/src/csv.mjs)."""
    text = text.lstrip('﻿')
    rows = [r for r in csv.reader(io.StringIO(text)) if any(c.strip() for c in r) and not r[0].strip().startswith('#')]
    if not rows: return []
    head = [h.strip() for h in rows[0]]
    return [{h: (r[i].strip() if i < len(r) else '') for i, h in enumerate(head)} for r in rows[1:]]


class Division:
    def __init__(self, key):
        self.key = key; self.dir = os.path.join(DIVISIONS_DIR, key); self.data_dir = os.path.join(self.dir, 'data')
        f = os.path.join(self.dir, 'division.json')
        if not os.path.exists(f): raise SystemExit(f'no division "{key}": {f} is missing (divisions/README.md says how to add one)')
        self.cfg = json.load(open(f, encoding='utf-8'))
        if self.cfg['key'] != key: raise SystemExit(f'{f}: "key" is {self.cfg["key"]}, the folder is {key}')
        lp = os.path.join(DIVISIONS_DIR, 'local.json')
        self._local = json.load(open(lp, encoding='utf-8')).get('vars', {}) if os.path.exists(lp) else {}
        home = os.path.expanduser('~')
        self._vars = {'REPO': REPO, 'DESKTOP': os.path.dirname(REPO), 'HOME': home, 'LOCALAPPDATA': os.environ.get('LOCALAPPDATA') or os.path.join(home, 'AppData', 'Local')}
        self.identity = self.cfg['identity']; self.conferences = self.cfg['conferences']; self.at_large = self.cfg.get('atLarge')
        self.groups = self.conferences + ([self.at_large] if self.at_large else [])
        # by selected_as; "aliases" are further selected_as values meaning the same group
        self.group_by_name = {n: g for g in self.groups for n in [g['name'], *g.get('aliases', [])]}; self.group_by_key = {g['key']: g for g in self.groups}
        self.frontend = self.cfg.get('frontend', {}); self.sources = self.cfg.get('sources', {}); self.ratings = self.cfg.get('ratings', {})
        self.ported = self.cfg.get('ported', []); self.files = self.cfg['files']

    def _lookup(self, n):
        return self._vars.get(n) or os.environ.get(n) or self._local.get(n)

    def _fill(self, s):
        v = str(s)
        for _ in range(5):
            w = _TOKEN.sub(lambda m: self._lookup(m.group(1)) or m.group(0), v)
            if w == v: break
            v = w
        return v

    def _abs(self, s):
        v = self._fill(s)
        return os.path.normpath(v if os.path.isabs(v) or v.startswith('${') else os.path.join(REPO, v))

    def path(self, name, *more):
        """A path of "paths" (roster, gameCopy, baseGame, modDrop, rpcs3, baseSave, simProject), absolute."""
        v = self.cfg['paths']
        for k in name.split('.'): v = v[k]
        v = self._abs(v); m = _TOKEN.search(v)
        if m: raise SystemExit(f'path {name}: {m.group(1)} is not set (environment variable, or "vars" in divisions/local.json)')
        return os.path.join(v, *more)

    def build_dir(self, name, *more):
        """A build folder of "paths.build"; DIVISION_BUILD_<NAME> redirects it (test builds)."""
        v = os.environ.get('DIVISION_BUILD_' + name.upper()) or self.cfg['paths']['build'][name]
        return os.path.join(self._abs(v), *more)

    def roster_dir(self, *more): return self.path('roster', *more)
    def roster_file(self, name): return self.roster_dir(*self.files[name].split('/'))
    def usrdir(self, which, *more): return self.path(which, 'PS3_GAME', 'USRDIR', *more)
    def conference_logo(self, logo): return self.roster_dir(*self.files['conferenceLogos'].split('/'), logo + '.png')

    def table(self, name):
        p = os.path.join(self.data_dir, name + '.csv')
        return parse_csv(open(p, encoding='utf-8').read()) if os.path.exists(p) else []

    def layout(self, name=None):
        name = name or self.cfg['layouts']['default']; l = self.cfg['layouts'][name]; slots = []
        for s in l['slots']:
            members = [{'key': m['key'], 'dgid': m.get('dgid', 30), **({'division': m['division']} if m.get('division') else {})} for m in s['members']]
            al = bool(self.at_large) and any(m['key'] == self.at_large['key'] for m in members)
            slots.append({**s, 'cnam': s.get('cnam') or self.group_by_key[members[0]['key']]['cnam'], 'members': members, 'atLarge': al})
        return {'name': name, 'note': l.get('note', ''), 'slots': slots}


_cache = {}
def load_division(key=None):
    key = key or division_key()
    if key not in _cache: _cache[key] = Division(key)
    return _cache[key]


def tile_rows(n, per):
    """n items in rows of at most `per`, each row centred: [(row, col, in_row)] in order. Used wherever art shows one
    tile per conference, so a division with more or fewer conferences still fits."""
    rows = math.ceil(n / per) if n else 0
    return [(k // per, k % per, per if k // per < rows - 1 else n - per * (rows - 1)) for k in range(n)]
