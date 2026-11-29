"""Build the real 2027 draft class: consensus of published big boards + ESPN roster bios + ESPN college stats.

Inputs: pipeline/research/boards.json (rows collected from published rankings), raw/espn/* (see fetch_espn.py).
Output: public/data/prospects_raw.json. Ratings are added later by the game's prospect model.
"""
import json, os, re, glob, time, subprocess, statistics, unicodedata, collections
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, 'raw', 'espn')
UA = 'nfl-gm-sim-research/0.1'

CONF = {
 'SEC': ['Alabama', 'Arkansas', 'Auburn', 'Florida', 'Georgia', 'Kentucky', 'LSU', 'Mississippi State', 'Missouri', 'Ole Miss', 'Oklahoma', 'South Carolina', 'Tennessee', 'Texas', 'Texas A&M', 'Vanderbilt'],
 'Big Ten': ['Illinois', 'Indiana', 'Iowa', 'Maryland', 'Michigan', 'Michigan State', 'Minnesota', 'Nebraska', 'Northwestern', 'Ohio State', 'Oregon', 'Penn State', 'Purdue', 'Rutgers', 'UCLA', 'USC', 'Washington', 'Wisconsin'],
 'Big 12': ['Arizona', 'Arizona State', 'Baylor', 'BYU', 'Cincinnati', 'Colorado', 'Houston', 'Iowa State', 'Kansas', 'Kansas State', 'Oklahoma State', 'TCU', 'Texas Tech', 'UCF', 'Utah', 'West Virginia'],
 'ACC': ['Boston College', 'California', 'Clemson', 'Duke', 'Florida State', 'Georgia Tech', 'Louisville', 'Miami', 'NC State', 'North Carolina', 'Pittsburgh', 'SMU', 'Stanford', 'Syracuse', 'Virginia', 'Virginia Tech', 'Wake Forest'],
}
CONF_OF = {s: c for c, ss in CONF.items() for s in ss}
SCHOOL_ALIAS = {'Miami (FL)': 'Miami', 'Miami (Fla.)': 'Miami', 'Miami FL': 'Miami', 'Mississippi': 'Ole Miss', 'Pitt': 'Pittsburgh', 'N.C. State': 'NC State', 'North Carolina State': 'NC State',
                'Southern California': 'USC', 'Central Florida': 'UCF', 'Brigham Young': 'BYU', 'Texas Christian': 'TCU', 'Southern Methodist': 'SMU', 'Louisiana State': 'LSU',
                'Penn St.': 'Penn State', 'Ohio St.': 'Ohio State', 'Cal': 'California', 'Hawaii': "Hawai'i", 'San Jose State': 'San José State', 'UConn': 'UConn', 'Connecticut': 'UConn',
                'Appalachian St.': 'App State', 'Appalachian State': 'App State', 'UL Monroe': 'UL Monroe', 'Louisiana-Lafayette': 'Louisiana', 'Massachusetts': 'Massachusetts'}
POSMAP = {'QB': 'QB', 'RB': 'RB', 'FB': 'FB', 'WR': 'WR', 'TE': 'TE', 'OT': 'OT', 'T': 'OT', 'IOL': 'OG', 'OG': 'OG', 'G': 'OG', 'G/C': 'OG', 'C/G': 'C', 'OC': 'C', 'C': 'C', 'OL': 'OG',
          'EDGE': 'EDGE', 'DE': 'EDGE', 'DE/OLB': 'EDGE', 'OLB': 'EDGE', 'LB/EDGE': 'EDGE', 'DL/EDGE': 'EDGE', 'DL': 'DT', 'DT': 'DT', 'DL3T': 'DT', '3-4DE': 'DT', 'NT': 'DT', 'DL1T': 'DT', 'DL5T': 'DT',
          'LB': 'LB', 'ILB': 'LB', 'CB': 'CB', 'CBN': 'CB', 'S': 'S', 'FS': 'S', 'SS': 'S', 'DB': 'CB', 'K': 'K', 'P': 'P', 'PK': 'K', 'LS': 'LS', 'ATH': 'WR'}
# roughly how many overall picks pass per player taken at a position (to turn a position rank into an overall rank)
PER_POS = {'QB': 15, 'RB': 11, 'FB': 120, 'WR': 7.2, 'TE': 15, 'OT': 10.5, 'OG': 12, 'C': 26, 'EDGE': 8, 'DT': 10, 'LB': 10.5, 'CB': 7.4, 'S': 12, 'K': 110, 'P': 120, 'LS': 250}

def norm(n):
    n = unicodedata.normalize('NFKD', n).encode('ascii', 'ignore').decode().lower()
    n = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b\.?", '', n)
    n = re.sub(r"[^a-z ]", '', n)
    return re.sub(r'\s+', ' ', n).strip()
def school_norm(s):
    s = (s or '').strip(); return SCHOOL_ALIAS.get(s, s)

# ------------------------------------------------------------------ ESPN rosters index
teams = json.load(open(os.path.join(D, 'teams_fbs.json')))
tl = {t['team']['id']: t['team'] for t in teams['sports'][0]['leagues'][0]['teams']}
by_name = collections.defaultdict(list); by_id = {}
for tid, t in tl.items():
    p = os.path.join(D, f'roster_{tid}.json')
    if not os.path.exists(p): continue
    r = json.load(open(p))
    for grp in r.get('athletes', []):
        for a in grp.get('items', []):
            rec = dict(id=a['id'], name=a.get('fullName') or a.get('displayName'), school=t['location'], ht=a.get('height'), wt=a.get('weight'),
                       pos=(a.get('position') or {}).get('abbreviation'), cls=(a.get('experience') or {}).get('displayValue'), yrs=(a.get('experience') or {}).get('years'),
                       home=(a.get('birthPlace') or {}).get('displayText'), jersey=a.get('jersey'))
            by_name[norm(rec['name'])].append(rec); by_id[a['id']] = rec
print('roster players', len(by_id))

# ------------------------------------------------------------------ consensus from boards
rows = json.load(open(os.path.join(HERE, 'research', 'boards.json')))
ALIAS = {}
def key_for(name):
    k = norm(name); return ALIAS.get(k, k)
agg = {}
for r in rows:
    nm = (r.get('player_name') or '').strip()
    if not nm: continue
    k = key_for(nm)
    a = agg.setdefault(k, dict(names=collections.Counter(), pos=collections.Counter(), school=collections.Counter(), est=[], src=set(), ht=[], wt=[], cls=collections.Counter(), notes=[]))
    a['names'][nm] += 1
    p = POSMAP.get((r.get('position') or '').strip().upper().replace(' ', ''))
    if p: a['pos'][p] += 1
    sc = school_norm(r.get('school'))
    if sc: a['school'][sc] += 1
    a['src'].add(r.get('source'))
    rk = r.get('rank')
    if isinstance(rk, (int, float)) and rk > 0 and p:
        a['est'].append((r.get('source'), float(rk) if r.get('rank_type') == 'overall' else float(rk) * PER_POS.get(p, 12) - PER_POS.get(p, 12) * 0.5, r.get('rank_type')))
    if r.get('height'): a['ht'].append(str(r['height']))
    if r.get('weight'): a['wt'].append(str(r['weight']))
    if r.get('class_year'): a['cls'][r['class_year']] += 1
    if r.get('note') and 'rank not visible' not in r['note'] and len(a['notes']) < 3: a['notes'].append(r['note'])

# merge first-name variants that share last name + school (Will/William etc.)
keys = list(agg)
def last_school(k): return (k.split(' ')[-1], agg[k]['school'].most_common(1)[0][0] if agg[k]['school'] else '')
groups = collections.defaultdict(list)
for k in keys: groups[last_school(k)].append(k)
for (ln, sc), ks in groups.items():
    if len(ks) < 2 or not sc: continue
    ks.sort(key=lambda k: -sum(agg[k]['names'].values()))
    main = ks[0]
    for other in ks[1:]:
        f1, f2 = main.split(' ')[0], other.split(' ')[0]
        samepos = agg[main]['pos'].most_common(1)[:1] == agg[other]['pos'].most_common(1)[:1]
        if samepos and (f1[:2] == f2[:2] or f1[0] == f2[0] and (len(f1) <= 2 or len(f2) <= 2)):
            for fld in ('names', 'pos', 'school', 'cls'): agg[main][fld].update(agg[other][fld])
            agg[main]['est'] += agg[other]['est']; agg[main]['src'] |= agg[other]['src']; agg[main]['ht'] += agg[other]['ht']; agg[main]['wt'] += agg[other]['wt']
            del agg[other]

def parse_ht(h):
    m = re.match(r"\s*(\d)\s*[-' ]\s*(\d{1,2})", h)
    if m: return int(m.group(1)) * 12 + int(m.group(2))
    m = re.match(r"^(\d)(\d{2})\d?$", h.strip())
    return int(m.group(1)) * 12 + int(m.group(2)) if m else None

pros = []
for k, a in agg.items():
    if not a['pos']: continue
    pos = a['pos'].most_common(1)[0][0]
    school = a['school'].most_common(1)[0][0] if a['school'] else None
    name = a['names'].most_common(1)[0][0]
    ov = [e for _, e, t in a['est'] if t == 'overall']; pr = [e for _, e, t in a['est'] if t == 'position']
    if ov: est = statistics.median(ov) if not pr else 0.7 * statistics.median(ov) + 0.3 * statistics.median(pr)
    elif pr: est = statistics.median(pr) * 1.1 + 12
    else: est = 330 - 12 * len(a['src'])       # mentioned but unranked: late-round range, earlier with more mentions
    est += max(0, 3 - len(a['src'])) * 4          # single-source players drift down
    cands = by_name.get(norm(name), [])
    m = [c for c in cands if school and c['school'] == school] or (cands if len(cands) == 1 and not school else [])
    e = m[0] if m else None
    hts = [x for x in (parse_ht(h) for h in a['ht']) if x]; wts = [int(re.sub(r'\D', '', w)) for w in a['wt'] if re.sub(r'\D', '', w)]
    pros.append(dict(key=k, name=e['name'] if e else name, pos=pos, school=e['school'] if e else school, est=est, nSources=len(a['src']), sources=sorted(s for s in a['src'] if s),
                     espnId=e['id'] if e else None, ht=int(e['ht']) if e and e.get('ht') else (int(statistics.median(hts)) if hts else None),
                     wt=int(e['wt']) if e and e.get('wt') else (int(statistics.median(wts)) if wts else None),
                     classYear=(e['cls'] if e and e.get('cls') else (a['cls'].most_common(1)[0][0] if a['cls'] else None)), hometown=e.get('home') if e else None, notes='; '.join(a['notes'])[:300], real=True))
pros.sort(key=lambda p: p['est'])
for i, p in enumerate(pros): p['consensusRank'] = i + 1
print('board prospects', len(pros), 'matched to ESPN', sum(1 for p in pros if p['espnId']))

# ------------------------------------------------------------------ production-based depth from national stat leaders
have = {p['espnId'] for p in pros if p['espnId']}
ld = json.load(open(os.path.join(D, 'leaders.json')))
ESPN_POS = {'QB': 'QB', 'RB': 'RB', 'FB': 'FB', 'WR': 'WR', 'TE': 'TE', 'OT': 'OT', 'OG': 'OG', 'G': 'OG', 'C': 'C', 'OL': 'OG', 'DE': 'EDGE', 'DT': 'DT', 'NT': 'DT', 'DL': 'DT', 'LB': 'LB', 'OLB': 'EDGE', 'ILB': 'LB',
            'CB': 'CB', 'S': 'S', 'DB': 'CB', 'FS': 'S', 'SS': 'S', 'PK': 'K', 'K': 'K', 'P': 'P', 'LS': 'LS', 'EDGE': 'EDGE'}
CAT_POS = {'passingYards': {'QB'}, 'rushingYards': {'RB'}, 'receivingYards': {'WR', 'TE'}, 'receptions': {'WR', 'TE'}, 'sacks': {'EDGE', 'DT', 'LB'}, 'interceptions': {'CB', 'S'}, 'totalTackles': {'LB', 'S', 'DT', 'EDGE', 'CB'}}
score = collections.defaultdict(float)
for c in ld['categories']:
    if c['name'] not in CAT_POS: continue
    n = len(c['leaders'])
    for i, l in enumerate(c['leaders']):
        m = re.search(r'/athletes/(\d+)', l['athlete']['$ref'])
        if not m: continue
        aid = m.group(1); rec = by_id.get(aid)
        if not rec or aid in have: continue
        pos = ESPN_POS.get(rec['pos'] or '')
        if pos not in CAT_POS[c['name']]: continue
        if (rec.get('yrs') or 0) < 3: continue            # juniors and seniors only
        score[aid] = max(score[aid], 1 - i / n)
extra = sorted(score.items(), key=lambda kv: -kv[1])
QUOTA = {'QB': 10, 'RB': 22, 'WR': 34, 'TE': 14, 'EDGE': 28, 'DT': 22, 'LB': 30, 'CB': 30, 'S': 26}
cnt = collections.Counter(); base = len(pros)
for aid, sc in extra:
    rec = by_id[aid]; pos = ESPN_POS[rec['pos']]
    if cnt[pos] >= QUOTA.get(pos, 0): continue
    power = rec['school'] in CONF_OF or rec['school'] == 'Notre Dame'
    if sc < (0.55 if power else 0.8): continue
    cnt[pos] += 1
    pros.append(dict(key=norm(rec['name']) + '|' + rec['school'], name=rec['name'], pos=pos, school=rec['school'], est=base + 40 + (1 - sc) * 250 + (0 if power else 40), nSources=0, sources=['ESPN national stat leaders (production-based, not on a published board)'],
                     espnId=aid, ht=int(rec['ht']) if rec.get('ht') else None, wt=int(rec['wt']) if rec.get('wt') else None, classYear=rec.get('cls'), hometown=rec.get('home'), notes='', real=True))
pros.sort(key=lambda p: p['est'])
for i, p in enumerate(pros): p['consensusRank'] = i + 1 if p['nSources'] else None; p['boardOrder'] = i + 1
print('with production depth', len(pros), dict(cnt))

# ------------------------------------------------------------------ college stats for matched players
def get(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 50:
        try: return json.load(open(path))
        except Exception: pass
    r = subprocess.run(['curl', '-sL', '--max-time', '40', '-A', UA, '-o', path, '-w', '%{http_code}', url], capture_output=True, text=True); time.sleep(0.3)
    if r.stdout.strip() != '200': return None
    try: return json.load(open(path))
    except Exception: return None
os.makedirs(os.path.join(D, 'stats'), exist_ok=True)
got = 0
for p in pros:
    p['conf'] = CONF_OF.get(p['school'], 'Other')
    p['stats'] = []
    if not p['espnId']: continue
    d = get(f"https://site.web.api.espn.com/apis/common/v3/sports/football/college-football/athletes/{p['espnId']}/stats", os.path.join(D, 'stats', f"{p['espnId']}.json"))
    if not d: continue
    seasons = collections.defaultdict(dict)
    for cat in d.get('categories', []):
        names = cat.get('names', [])
        for st in cat.get('statistics', []):
            yr = (st.get('season') or {}).get('year')
            if not yr: continue
            for n, v in zip(names, st.get('stats', [])):
                try: seasons[yr][f"{cat.get('name')}.{n}"] = float(str(v).replace(',', ''))
                except ValueError: pass
    p['stats'] = [dict(season=y, line=l) for y, l in sorted(seasons.items())]
    got += bool(p['stats'])
print('with stats', got)
for p in pros: p.pop('key', None); p.pop('est', None)
out = os.path.join(HERE, '..', 'public', 'data', 'prospects_raw.json')
json.dump(pros, open(out, 'w'), separators=(',', ':'))
print('size MB', round(os.path.getsize(out) / 1e6, 2))
print(collections.Counter(p['pos'] for p in pros)); print(collections.Counter(p['conf'] for p in pros))
for p in pros[:25]: print(p['boardOrder'], p['name'], p['pos'], p['school'], p['classYear'], p['ht'], p['wt'], p['nSources'], len(p['stats']))
