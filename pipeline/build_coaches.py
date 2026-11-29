"""Merge researched coach profiles with tendencies computed from 2026 play-by-play and charting data.
Output: public/data/coaches.json  {coaches:[...], teamTendencies:{TEAM:{...}}}
Ratings in the profiles are editorial estimates; tendencies are measured."""
import json, os, re, hashlib
import pandas as pd, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); RAW = os.path.join(HERE, 'raw')
def h01(*p): return int(hashlib.md5('|'.join(map(str, p)).encode()).hexdigest()[:12], 16) / 16 ** 12
NAME2ID = {'Arizona Cardinals': 'ARI', 'Atlanta Falcons': 'ATL', 'Baltimore Ravens': 'BAL', 'Buffalo Bills': 'BUF', 'Carolina Panthers': 'CAR', 'Chicago Bears': 'CHI', 'Cincinnati Bengals': 'CIN', 'Cleveland Browns': 'CLE',
 'Dallas Cowboys': 'DAL', 'Denver Broncos': 'DEN', 'Detroit Lions': 'DET', 'Green Bay Packers': 'GB', 'Houston Texans': 'HOU', 'Indianapolis Colts': 'IND', 'Jacksonville Jaguars': 'JAX', 'Kansas City Chiefs': 'KC',
 'Las Vegas Raiders': 'LV', 'Los Angeles Chargers': 'LAC', 'Los Angeles Rams': 'LA', 'Miami Dolphins': 'MIA', 'Minnesota Vikings': 'MIN', 'New England Patriots': 'NE', 'New Orleans Saints': 'NO', 'New York Giants': 'NYG',
 'New York Jets': 'NYJ', 'Philadelphia Eagles': 'PHI', 'Pittsburgh Steelers': 'PIT', 'San Francisco 49ers': 'SF', 'Seattle Seahawks': 'SEA', 'Tampa Bay Buccaneers': 'TB', 'Tennessee Titans': 'TEN', 'Washington Commanders': 'WAS'}

# ---------------------------------------------------------------- measured tendencies
pbp = pd.read_csv(os.path.join(RAW, 'play_by_play_2026.csv.gz'), low_memory=False)
pbp = pbp[(pbp.season_type == 'REG')]
ftn = pd.read_csv(os.path.join(RAW, 'ftn_charting_2026.csv'), low_memory=False)
ftn = ftn.rename(columns={'nflverse_game_id': 'game_id', 'nflverse_play_id': 'play_id'})
m = pbp.merge(ftn, on=['game_id', 'play_id'], how='left', suffixes=('', '_f'))
plays = m[(m['pass'] == 1) | (m['rush'] == 1)]
plays = plays[plays.two_point_attempt != 1]
neutral = plays[(plays.wp.between(0.2, 0.8)) & (plays.down.isin([1, 2])) & (plays.half_seconds_remaining > 120)]
tend = {}
def rate(s): return float(np.nanmean(s.astype(float))) if len(s) else None
for t in sorted(plays.posteam.dropna().unique()):
    o = plays[plays.posteam == t]; on = neutral[neutral.posteam == t]; d = plays[plays.defteam == t]
    passes = o[o['pass'] == 1]; att = passes[passes.pass_attempt == 1]
    f4 = m[(m.posteam == t) & (m.down == 4) & (m.ydstogo <= 3) & (m.yardline_100 <= 60) & m.wp.between(0.15, 0.85)]
    go = f4[(f4['pass'] == 1) | (f4['rush'] == 1)]
    dpass = d[d['pass'] == 1]
    runs = o[(o.rush == 1) & (o.qb_scramble != 1)]
    tend[t] = dict(
        passRate=rate(on['pass']), deepRate=rate(att.air_yards >= 20), shotgun=rate(o.shotgun), noHuddle=rate(o.no_huddle),
        playAction=rate(passes.is_play_action) if 'is_play_action' in passes else None, motion=rate(o.is_motion) if 'is_motion' in o else None,
        screen=rate(passes.is_screen_pass) if 'is_screen_pass' in passes else None,
        fourthDown=float(len(go) / len(f4)) if len(f4) >= 5 else None,
        blitz=rate(dpass.n_blitzers >= 1) if 'n_blitzers' in dpass else None,
        lightBox=rate(d[d.rush == 1].n_defense_box <= 6) if 'n_defense_box' in d else None,
        runMiddle=rate(runs.run_location == 'middle'), sample=int(len(o)))
tdf = pd.DataFrame(tend).T
print(tdf.describe().loc[['mean', 'min', 'max']].round(3).to_string())

# ---------------------------------------------------------------- head coach records before the 2026 season
g = pd.read_csv(os.path.join(RAW, 'games.csv'), low_memory=False); g = g[g.home_score.notna() & (g.season < 2026)]
rec = {}
for _, r in g.iterrows():
    for c, a, b in ((r.home_coach, r.home_score, r.away_score), (r.away_coach, r.away_score, r.home_score)):
        if not isinstance(c, str): continue
        x = rec.setdefault(c, dict(w=0, l=0, t=0, pw=0, pl=0)); po = r.game_type != 'REG'
        if a > b: x['pw' if po else 'w'] += 1
        elif a < b: x['pl' if po else 'l'] += 1
        else: x['t'] += 1

# ---------------------------------------------------------------- profiles
def scheme_id(label, role, desc=''):
    if desc:
        first = scheme_id(label, role, '')
        if first not in ('west_coast', 'multiple') or not desc: return first
    s = (label + ' ' + desc).lower()
    if role in ('OC',) or role == 'off':
        for k, v in (('wide-zone', 'wide_zone'), ('wide zone', 'wide_zone'), ('shanahan', 'wide_zone'), ('mcvay', 'wide_zone'), ('outside-zone', 'wide_zone'), ('air raid', 'spread'), ('spread', 'spread'), ('rpo', 'spread'),
                     ('erhardt', 'erhardt_perkins'), ('perkins', 'erhardt_perkins'), ('vertical', 'vertical'), ('coryell', 'vertical'), ('power', 'power_run'), ('gap', 'power_run'), ('west coast', 'west_coast')):
            if k in s: return v
        return 'west_coast'
    for k, v in (('fangio', 'two_high'), ('wide-9', 'wide9'), ('wide 9', 'wide9'), ('two-high', 'two_high'), ('simulat', 'multiple'), ('amoeba', 'multiple'), ('cover 3', 'cover3'), ('quarters', 'two_high'), ('cover-3', 'cover3'), ('seattle', 'cover3'), ('single-high', 'cover3'), ('blitz', 'pressure'), ('pressure', 'pressure'),
                 ('wide-9', 'wide9'), ('wide 9', 'wide9'), ('attack', 'wide9'), ('amoeba', 'multiple'), ('multiple', 'multiple'), ('hybrid', 'multiple'), ('two-gap', 'three_four'), ('3-4', 'three_four'), ('tampa', 'wide9'), ('4-3', 'wide9'), ('man-heavy', 'pressure')):
        if k in s: return v
    return 'multiple'
RMAP = dict(leadership='leadership', game_management='gameMgmt', offense_acumen='offense', defense_acumen='defense', player_development='development', discipline='discipline',
            scheme_design='scheme', play_calling='playCalling', adaptability='adaptability', ego='ego', reputation='reputation')
A = json.load(open(os.path.join(HERE, 'research', 'coaches_A.json'))); B = json.load(open(os.path.join(HERE, 'research', 'coaches_B.json')))
out = []; seen = {}
for c in A + B:
    team = NAME2ID.get(c.get('team'), c.get('team')); role = c['role']
    status = str(c.get('status') or c.get('status_as_of_2026_11_29') or 'current').lower()
    change = c.get('staff_change') or c.get('replaced')
    sch = c.get('scheme') or {}
    label = sch.get('label') or ''
    ratings = {RMAP[k]: int(v) for k, v in (c.get('ratings') or {}).items() if k in RMAP and isinstance(v, (int, float))}
    pc = str(c.get('play_caller') or '').lower()
    if role == 'HC':
        neg = pc.startswith(('no', 'neither', 'none')) or 'does not call' in pc[:60] or 'neither' in pc[:40]
        io, idf = pc.find('offens'), pc.find('defens')
        caller = 'none' if neg or (io < 0 and idf < 0) else ('offense' if (io >= 0 and (idf < 0 or io < idf)) else 'defense')
    else: caller = 'no' if (pc.startswith('no') or 'does not call' in pc or 'hc calls' in pc or 'head coach calls' in pc) else 'yes'
    rep = ratings.get('reputation', 60)
    sal = round((4.5 + (rep - 40) / 59 * 13.5) if role == 'HC' else (1.2 + (rep - 40) / 59 * 3.8) if role != 'STC' else (0.7 + (rep - 40) / 59 * 1.6), 2)
    hc_side = None
    if role == 'HC': hc_side = 'off' if ratings.get('offense', 50) >= ratings.get('defense', 50) else 'def'
    o = dict(id=f"c_{team}_{role}_{re.sub(r'[^a-z]', '', c['name'].lower())}", name=c['name'], team=team, role=role, age=2026 - int(c['birth_year']) if c.get('birth_year') else (38 + int(h01(c['name']) * 20)),
             since=c.get('first_year_in_this_job'), playCaller=caller, playCallerNote=c.get('play_caller'), schemeLabel=label, schemeText=sch.get('description'),
             scheme=scheme_id(label, 'off' if (role == 'OC' or hc_side == 'off') else 'def', sch.get('description') or '') if role != 'STC' else 'st', hcSide=hc_side,
             ratings=ratings, contract=dict(salary=max(sal, 0.5), years=2 + int(h01(c['name'], 'yrs') * 4)), reputationText=c.get('reputation_text'), strengths=c.get('strengths') or [], weaknesses=c.get('weaknesses') or [],
             tendencyNotes=c.get('tendencies') or [], mentors=c.get('mentors') or [], previous=c.get('previous_jobs') or [], accomplishments=c.get('accomplishments') or [],
             confidence=c.get('confidence'), sources=(c.get('sources') or [])[:6], real=True, statusNote=status, change=change, record=rec.get(c['name']))
    out.append(o)
# who held each job at Week 1? Fired in-season predecessors held it; their interim successors did not.
by_slot = {}
for o in out: by_slot.setdefault((o['team'], o['role']), []).append(o)
for (team, role), lst in by_slot.items():
    if len(lst) == 1: lst[0]['week1'] = True; continue
    for o in lst:
        fired = any(k in o['statusNote'] for k in ('fired', 'former', 'replaced', 'predecessor', 'dismissed'))
        o['week1'] = fired
    if not any(o['week1'] for o in lst): lst[0]['week1'] = True
    for o in lst:
        if not o['week1']: o['interimLater'] = True
print('coaches', len(out), 'week1 holders', sum(1 for o in out if o['week1']))
print([(o['team'], o['role'], o['name'], o['statusNote'][:40]) for o in out if len(by_slot[(o['team'], o['role'])]) > 1])
import collections
print(collections.Counter((o['role'] if o['role'] != 'HC' else 'HC-' + o['hcSide'], o['scheme']) for o in out if o['role'] != 'STC'))
json.dump(dict(coaches=out, teamTendencies={t: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in d.items()} for t, d in tend.items()}),
          open(os.path.join(HERE, '..', 'public', 'data', 'coaches.json'), 'w'), separators=(',', ':'))
