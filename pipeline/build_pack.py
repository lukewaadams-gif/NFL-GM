"""Build the real-world data pack (teams, players, contracts, schedule, picks) from public nflverse files.

Run: python3 pipeline/build_pack.py   (expects raw files in pipeline/raw, see pipeline/README.md)
Output: public/data/pack.json  (coaches, staff pool and prospects are merged in by later scripts)
All money is in $ millions. Ratings are derived estimates, not official figures.
"""
import json, math, hashlib, os, sys
import numpy as np, pandas as pd, pyarrow.parquet as pq

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
OUT = os.path.join(HERE, '..', 'public', 'data')
os.makedirs(OUT, exist_ok=True)
SEASON = 2026
CAP = {2026: 301.2}
for y in range(2027, 2033):
    CAP[y] = round(CAP[y - 1] * 1.07, 1)
START_DATE = '2026-09-07'  # Monday of Week 1

def rd(name, **kw):
    return pd.read_csv(os.path.join(RAW, name), low_memory=False, **kw)

def h01(*parts):
    """Deterministic pseudo-random in [0,1) from a key."""
    s = hashlib.md5('|'.join(str(p) for p in parts).encode()).hexdigest()
    return int(s[:12], 16) / float(16 ** 12)

def hnorm(*parts):
    u1 = max(h01(*parts, 'a'), 1e-9); u2 = h01(*parts, 'b')
    return math.sqrt(-2 * math.log(u1)) * math.cos(2 * math.pi * u2)

def clamp(x, lo, hi):
    return max(lo, min(hi, x))

# ---------------------------------------------------------------- teams
NICK2ABBR = {}
tc = rd('teams_colors_logos.csv')
CUR = ['ARI','ATL','BAL','BUF','CAR','CHI','CIN','CLE','DAL','DEN','DET','GB','HOU','IND','JAX','KC','LV','LAC','LA','MIA','MIN','NE','NO','NYG','NYJ','PHI','PIT','SF','SEA','TB','TEN','WAS']
tc = tc[tc.team_abbr.isin(CUR)]
manual = json.load(open(os.path.join(HERE, 'manual', 'teams_manual.json'))); manual.pop('_note', None)
teams = []
for _, t in tc.iterrows():
    m = manual.get(t.team_abbr, {})
    NICK2ABBR[t.team_nick] = t.team_abbr
    city = t.team_name[: -len(t.team_nick)].strip()
    teams.append(dict(id=t.team_abbr, city=city, nick=t.team_nick, name=t.team_name, conf=t.team_conf,
                      div=t.team_division.split(' ')[1], colors=[t.team_color, t.team_color2], **m))
TEAM_IDS = [t['id'] for t in teams]

# ---------------------------------------------------------------- rosters (Week 1, 2026)
rw = rd('roster_weekly_2026.csv')
rw = rw[rw.team.isin(CUR)]
w1 = rw[rw.week == 1].copy()
w1 = w1[w1.status != 'RET']
w1 = w1.sort_values('status').drop_duplicates('gsis_id', keep='first')
# when does an injured-reserve player return to the active list?
act_weeks = rw[rw.status.isin(['ACT', 'INA'])].groupby('gsis_id').week.min().to_dict()
last_week = int(rw.week.max())

con = pq.read_table(os.path.join(RAW, 'contracts.parquet')).to_pandas()
con_act = con[(con.is_active == True) & con.gsis_id.notna()].sort_values('year_signed').drop_duplicates('gsis_id', keep='last').set_index('gsis_id')
players_master = rd('players.csv')
pm = players_master.set_index('gsis_id') if 'gsis_id' in players_master else None

POSMAP_CON = {'LT': 'OT', 'RT': 'OT', 'LG': 'OG', 'RG': 'OG', 'C': 'C', 'ED': 'EDGE', 'IDL': 'DT', 'LB': 'LB', 'CB': 'CB', 'S': 'S',
              'QB': 'QB', 'RB': 'RB', 'FB': 'FB', 'WR': 'WR', 'TE': 'TE', 'K': 'K', 'P': 'P', 'LS': 'LS'}
def map_pos(row):
    g = row.gsis_id
    if g in con_act.index:
        p = POSMAP_CON.get(con_act.at[g, 'position'])
        if p: return p
    d = str(row.depth_chart_position); w = row.weight if not pd.isna(row.weight) else 0
    if d in ('QB', 'RB', 'FB', 'WR', 'TE', 'C', 'K', 'P', 'LS', 'CB'): return d
    if d == 'T': return 'OT'
    if d == 'G': return 'OG'
    if d in ('DT', 'NT'): return 'DT'
    if d == 'DE': return 'DT' if w >= 285 else 'EDGE'
    if d == 'OLB': return 'EDGE' if w >= 245 else 'LB'
    if d in ('ILB', 'MLB', 'LB'): return 'LB'
    if d in ('FS', 'SS', 'S'): return 'S'
    p = str(row.position)
    return {'OL': 'OG', 'DL': 'DT', 'DB': 'CB'}.get(p, p)

w1['pos'] = w1.apply(map_pos, axis=1)

# ---------------------------------------------------------------- evidence for ratings
def load_stats():
    frames = []
    for y, wgt in ((2025, 1.0), (2026, 1.0)):
        s = rd(f'stats_player_week_{y}.csv'); s = s[s.season_type == 'REG']; s['wgt'] = wgt; frames.append(s)
    return pd.concat(frames)
st = load_stats()
num = st.select_dtypes('number').columns.difference(['season', 'week', 'wgt'])
agg = st.groupby('player_id')[list(num)].sum()
agg['games'] = st.groupby('player_id').size()

snaps = pd.concat([rd('snap_counts_2025.csv'), rd('snap_counts_2026.csv')])
snaps = snaps[snaps.game_type == 'REG']
snap_agg = snaps.groupby('pfr_player_id').agg(off=('offense_snaps', 'sum'), deff=('defense_snaps', 'sum'), stt=('st_snaps', 'sum'),
                                               offp=('offense_pct', 'mean'), defp=('defense_pct', 'mean'), g=('game_id', 'nunique'))
adv_def = rd('advstats_season_def.csv'); adv_def = adv_def[adv_def.season >= 2025].groupby('pfr_id').agg(
    tgt=('tgt', 'sum'), cmp=('cmp', 'sum'), ydsa=('yds', 'sum'), prss=('prss', 'sum'), hrry=('hrry', 'sum'), sk=('sk', 'sum'),
    comb=('comb', 'sum'), mtkl=('m_tkl', 'sum'), bltz=('bltz', 'sum'), ints=('int', 'sum'))
adv_rush = rd('advstats_season_rush.csv'); adv_rush = adv_rush[adv_rush.season >= 2025].groupby('pfr_id').agg(att=('att', 'sum'), yac=('yac', 'sum'), brk=('brk_tkl', 'sum'))
adv_rec = rd('advstats_season_rec.csv'); adv_rec = adv_rec[adv_rec.season >= 2025].groupby('pfr_id').agg(tgt=('tgt', 'sum'), yac=('yac', 'sum'), brk=('brk_tkl', 'sum'), drop=('drop', 'sum'), adot=('adot', 'mean'))
adv_pass = rd('advstats_season_pass.csv'); adv_pass = adv_pass[adv_pass.season >= 2025].groupby('pfr_id').agg(att=('pass_attempts', 'sum'), bad=('bad_throws', 'sum'), ontgt=('on_tgt_throws', 'sum'), prs=('times_pressured', 'sum'), scr=('scrambles', 'sum'), iay=('intended_air_yards', 'sum'))
comb = rd('combine.csv').drop_duplicates('pfr_id').set_index('pfr_id')
dv = rd('draft_values.csv').set_index('pick')

def pct_rank(series):
    return series.rank(pct=True, method='average')

def z(series):
    s = series.astype(float); sd = s.std()
    return (s - s.mean()) / sd if sd and sd > 0 else s * 0

rows = []
for _, r in w1.iterrows():
    g = r.gsis_id; pfr = r.pfr_id if isinstance(r.pfr_id, str) else None
    d = dict(gsis=g, pfr=pfr, pos=r.pos)
    c = con_act.loc[g] if g in con_act.index else None
    d['apy_pct'] = float(c.apy_cap_pct) if c is not None and not pd.isna(c.apy_cap_pct) else 0.0
    d['exp'] = int(r.years_exp) if not pd.isna(r.years_exp) else 0
    dn = r.draft_number
    d['pick'] = int(dn) if not pd.isna(dn) else None
    d['dval'] = float(dv.at[int(dn), 'otc']) if not pd.isna(dn) and int(dn) in dv.index else 0.0
    sn = snap_agg.loc[pfr] if pfr in snap_agg.index else None
    d['snaps'] = float(sn.off + sn.deff) if sn is not None else 0.0
    d['snap_pct'] = float(max(sn.offp, sn.defp)) if sn is not None else 0.0
    d['st_snaps'] = float(sn.stt) if sn is not None else 0.0
    a = agg.loc[g] if g in agg.index else None
    def A(k): return float(a[k]) if a is not None and k in a and not pd.isna(a[k]) else 0.0
    d['gp'] = A('games')
    for k in ['attempts', 'completions', 'passing_yards', 'passing_tds', 'passing_interceptions', 'sacks_suffered', 'passing_epa', 'passing_air_yards',
              'carries', 'rushing_yards', 'rushing_tds', 'rushing_epa', 'rushing_first_downs', 'receptions', 'targets', 'receiving_yards', 'receiving_tds',
              'receiving_epa', 'receiving_air_yards', 'receiving_yards_after_catch', 'def_tackles_solo', 'def_tackle_assists', 'def_tackles_for_loss',
              'def_sacks', 'def_qb_hits', 'def_interceptions', 'def_pass_defended', 'def_fumbles_forced', 'fg_made', 'fg_att', 'fg_long', 'pat_made', 'pat_att',
              'fg_made_50_59', 'fg_made_60_', 'pt_att', 'pt_yards', 'pt_net_yards', 'pt_inside_20', 'punt_returns', 'punt_return_yards', 'kickoff_returns',
              'kickoff_return_yards', 'rushing_fumbles', 'penalties', 'passing_cpoe']:
        d[k] = A(k)
    ad = adv_def.loc[pfr] if pfr in adv_def.index else None
    for k in ['tgt', 'cmp', 'ydsa', 'prss', 'hrry', 'comb', 'mtkl', 'bltz']:
        d['d_' + k] = float(ad[k]) if ad is not None and not pd.isna(ad[k]) else 0.0
    ar = adv_rush.loc[pfr] if pfr in adv_rush.index else None
    d['r_yac'] = float(ar.yac) if ar is not None and not pd.isna(ar.yac) else 0.0; d['r_brk'] = float(ar.brk) if ar is not None and not pd.isna(ar.brk) else 0.0
    ac = adv_rec.loc[pfr] if pfr in adv_rec.index else None
    d['c_brk'] = float(ac.brk) if ac is not None and not pd.isna(ac.brk) else 0.0; d['c_drop'] = float(ac['drop']) if ac is not None and not pd.isna(ac['drop']) else 0.0
    d['c_adot'] = float(ac.adot) if ac is not None and not pd.isna(ac.adot) else 0.0
    ap = adv_pass.loc[pfr] if pfr in adv_pass.index else None
    d['p_bad'] = float(ap.bad) if ap is not None and not pd.isna(ap.bad) else 0.0; d['p_att'] = float(ap.att) if ap is not None and not pd.isna(ap.att) else 0.0
    d['p_scr'] = float(ap.scr) if ap is not None and not pd.isna(ap.scr) else 0.0; d['p_iay'] = float(ap.iay) if ap is not None and not pd.isna(ap.iay) else 0.0
    cb = comb.loc[pfr] if pfr in comb.index else None
    for k in ['forty', 'bench', 'vertical', 'broad_jump', 'cone', 'shuttle']:
        d[k] = float(cb[k]) if cb is not None and not pd.isna(cb[k]) else None
    rows.append(d)
ev = pd.DataFrame(rows).set_index('gsis')

def per(n, dnm, floor):
    return n / np.maximum(dnm, floor)

def production(ev):
    """Position-specific production z-score (0 if no sample)."""
    out = pd.Series(0.0, index=ev.index); samp = pd.Series(0.0, index=ev.index)
    for pos, grp in ev.groupby('pos'):
        g = grp
        if pos == 'QB':
            db = g.attempts + g.sacks_suffered
            v = 0.55 * z(per(g.passing_epa, db, 150)) + 0.25 * z(per(g.passing_yards - 45 * g.passing_interceptions + 20 * g.passing_tds, db, 150)) + 0.2 * z(per(g.rushing_yards, g.gp, 8))
            s = np.minimum(db / 500, 1)
        elif pos in ('RB', 'FB'):
            t = g.carries + g.targets
            v = 0.4 * z(per(g.rushing_yards + g.receiving_yards, g.gp, 8)) + 0.3 * z(per(g.rushing_epa + g.receiving_epa, t, 80)) + 0.3 * z(per(g.r_yac + 6 * g.r_brk, g.carries, 80))
            s = np.minimum(t / 250, 1)
        elif pos in ('WR', 'TE'):
            v = 0.5 * z(per(g.receiving_yards, g.gp, 8)) + 0.3 * z(per(g.receiving_epa, g.targets, 40)) + 0.2 * z(per(g.receiving_tds + g.receptions * 0.1, g.gp, 8))
            s = np.minimum(g.targets / 120, 1)
        elif pos == 'EDGE':
            sn = np.maximum(g.snaps, 300)
            v = 0.6 * z((g.d_prss + 2.5 * g.def_sacks + g.def_qb_hits) / sn) + 0.4 * z((g.def_tackles_for_loss * 2 + g.d_comb * 0.3) / sn)
            s = np.minimum(g.snaps / 900, 1)
        elif pos == 'DT':
            sn = np.maximum(g.snaps, 300)
            v = 0.5 * z((g.d_prss + 2.5 * g.def_sacks + g.def_qb_hits) / sn) + 0.5 * z((g.def_tackles_for_loss * 2 + g.d_comb * 0.5) / sn)
            s = np.minimum(g.snaps / 800, 1)
        elif pos == 'LB':
            sn = np.maximum(g.snaps, 300)
            v = 0.5 * z((g.d_comb + 3 * g.def_tackles_for_loss) / sn) + 0.25 * z((g.def_pass_defended * 3 + g.def_interceptions * 6 + g.def_sacks * 3) / sn) - 0.25 * z(per(g.d_mtkl, g.d_comb + g.d_mtkl, 30))
            s = np.minimum(g.snaps / 900, 1)
        elif pos in ('CB', 'S'):
            sn = np.maximum(g.snaps, 300)
            v = 0.45 * z((g.def_pass_defended * 2 + g.def_interceptions * 5) / sn) - 0.35 * z(per(g.d_ydsa, g.d_tgt, 25)) + 0.2 * z(g.d_comb / sn)
            s = np.minimum(g.snaps / 900, 1)
        elif pos == 'K':
            v = 0.7 * z(per(g.fg_made, g.fg_att, 15)) + 0.3 * z(per(g.fg_made_50_59 + g.fg_made_60_, g.gp, 8)); s = np.minimum(g.fg_att / 35, 1)
        elif pos == 'P':
            v = 0.6 * z(per(g.pt_net_yards, g.pt_att, 25)) + 0.4 * z(per(g.pt_inside_20, g.pt_att, 25)); s = np.minimum(g.pt_att / 70, 1)
        else:  # OL, LS: no individual stats
            v = pd.Series(0.0, index=g.index); s = pd.Series(0.0, index=g.index)
        out.loc[g.index] = np.clip(v, -2.5, 2.5); samp.loc[g.index] = s
    return out, samp

ev['prod'], ev['samp'] = production(ev)
ev['z_apy'] = 0.0; ev['z_snap'] = 0.0; ev['z_draft'] = 0.0
for pos, grp in ev.groupby('pos'):
    ev.loc[grp.index, 'z_apy'] = np.clip(z(np.sqrt(grp.apy_pct)), -2.5, 3.2)
    ev.loc[grp.index, 'z_snap'] = np.clip(z(grp.snap_pct * np.minimum(grp.snaps / 600, 1)), -2, 2)
ev['z_draft'] = np.clip(z(np.sqrt(ev.dval)), -1.2, 3)

def blend(r):
    young = clamp((4 - r.exp) / 4, 0, 1)             # rookie-deal players: pay says little, draft slot says more
    no_stats = r.pos in ('OT', 'OG', 'C', 'LS')
    w_prod = 0.0 if no_stats else 0.42 * r.samp
    w_apy = 0.34 * (1 - 0.75 * young)
    w_draft = 0.30 * young + 0.04
    w_snap = 0.30 if not no_stats else 0.42
    tot = w_prod + w_apy + w_draft + w_snap
    return (w_prod * r['prod'] + w_apy * r.z_apy + w_draft * r.z_draft + w_snap * r.z_snap) / tot * min(1.0, 0.75 + tot * 0.3)
ev['score'] = ev.apply(blend, axis=1)

Q = [(0.0, 45), (0.05, 52), (0.2, 59), (0.4, 65), (0.6, 71), (0.75, 76), (0.88, 82), (0.95, 87), (0.985, 92), (1.0, 98)]
def q2ovr(p):
    for (a, x), (b, y) in zip(Q, Q[1:]):
        if p <= b:
            return x + (y - x) * (p - a) / (b - a)
    return Q[-1][1]
ev['pct'] = ev.groupby('pos').score.transform(pct_rank)
ev['ovr_t'] = ev.pct.map(q2ovr)

# ---------------------------------------------------------------- attributes
ATTRS = {
    'QB': ['arm', 'sac', 'mac', 'dac', 'pkt', 'dec', 'mob', 'run'],
    'RB': ['vis', 'elu', 'pwr', 'rec', 'pbk', 'bsec'],
    'FB': ['rbk', 'pbk', 'pwr', 'rec', 'bsec'],
    'WR': ['rte', 'hnd', 'rel', 'cit', 'yac', 'blk'],
    'TE': ['rte', 'hnd', 'cit', 'yac', 'rbk', 'pbk'],
    'OT': ['pbk', 'rbk', 'zon', 'anc', 'tec'],
    'OG': ['pbk', 'rbk', 'zon', 'anc', 'tec'],
    'C': ['pbk', 'rbk', 'zon', 'anc', 'tec'],
    'EDGE': ['prs', 'bnd', 'pmv', 'rdf', 'tck', 'drp'],
    'DT': ['prs', 'pmv', 'rdf', 'shd', 'tck'],
    'LB': ['tck', 'rdf', 'cov', 'blz', 'ins', 'shd'],
    'CB': ['man', 'zcv', 'prc', 'bsk', 'tck'],
    'S': ['zcv', 'man', 'bsk', 'tck', 'rdf', 'rng'],
    'K': ['kpw', 'kac'], 'P': ['ppw', 'pac'], 'LS': ['snp'],
}
ATH = ['spd', 'str', 'agi', 'awr']
# default (scheme-neutral) weights for overall, per position
OVR_W = {
    'QB': dict(arm=1.0, sac=1.4, mac=1.3, dac=1.0, pkt=1.2, dec=1.5, mob=0.5, run=0.2, awr=1.0),
    'RB': dict(vis=1.3, elu=1.2, pwr=0.9, rec=0.7, pbk=0.4, bsec=0.5, spd=1.1, agi=0.8, awr=0.4),
    'FB': dict(rbk=1.5, pbk=0.8, pwr=0.8, rec=0.5, bsec=0.3, str=0.8, awr=0.5),
    'WR': dict(rte=1.4, hnd=1.2, rel=0.9, cit=0.8, yac=0.8, blk=0.2, spd=1.2, agi=0.7, awr=0.5),
    'TE': dict(rte=1.0, hnd=1.1, cit=0.8, yac=0.6, rbk=1.0, pbk=0.5, spd=0.6, str=0.5, awr=0.5),
    'OT': dict(pbk=1.7, rbk=1.1, zon=0.6, anc=0.9, tec=0.9, str=0.6, agi=0.5, awr=0.6),
    'OG': dict(pbk=1.2, rbk=1.4, zon=0.6, anc=1.0, tec=0.9, str=0.8, agi=0.3, awr=0.6),
    'C': dict(pbk=1.2, rbk=1.2, zon=0.7, anc=0.9, tec=1.0, str=0.6, agi=0.3, awr=1.0),
    'EDGE': dict(prs=1.7, bnd=1.0, pmv=0.9, rdf=0.9, tck=0.5, drp=0.2, spd=0.7, str=0.6, awr=0.5),
    'DT': dict(prs=1.2, pmv=1.0, rdf=1.4, shd=1.0, tck=0.6, str=1.0, agi=0.3, awr=0.5),
    'LB': dict(tck=1.2, rdf=1.0, cov=1.1, blz=0.5, ins=1.2, shd=0.6, spd=0.8, awr=0.6),
    'CB': dict(man=1.4, zcv=1.3, prc=0.7, bsk=0.9, tck=0.4, spd=1.2, agi=0.9, awr=0.6),
    'S': dict(zcv=1.3, man=0.7, bsk=0.9, tck=0.9, rdf=0.7, rng=1.1, spd=0.8, awr=0.8),
    'K': dict(kpw=1.0, kac=1.6), 'P': dict(ppw=1.0, pac=1.2), 'LS': dict(snp=1.0),
}
ATH_BASE = {  # typical athletic levels relative to overall
    'QB': dict(spd=-8, str=-14, agi=-6, awr=2), 'RB': dict(spd=6, str=-6, agi=6, awr=-2), 'FB': dict(spd=-8, str=4, agi=-8, awr=0),
    'WR': dict(spd=8, str=-14, agi=7, awr=-1), 'TE': dict(spd=-2, str=0, agi=-3, awr=0), 'OT': dict(spd=-22, str=8, agi=-14, awr=0),
    'OG': dict(spd=-25, str=10, agi=-17, awr=0), 'C': dict(spd=-25, str=7, agi=-16, awr=3), 'EDGE': dict(spd=0, str=3, agi=0, awr=-1),
    'DT': dict(spd=-16, str=10, agi=-10, awr=-1), 'LB': dict(spd=0, str=0, agi=-1, awr=1), 'CB': dict(spd=9, str=-14, agi=8, awr=-1),
    'S': dict(spd=5, str=-8, agi=4, awr=1), 'K': dict(spd=-25, str=-25, agi=-20, awr=0), 'P': dict(spd=-25, str=-25, agi=-20, awr=0),
    'LS': dict(spd=-25, str=-5, agi=-20, awr=0),
}
FORTY_REF = {'QB': 4.78, 'RB': 4.52, 'FB': 4.72, 'WR': 4.48, 'TE': 4.68, 'OT': 5.18, 'OG': 5.24, 'C': 5.22, 'EDGE': 4.70, 'DT': 5.02, 'LB': 4.64, 'CB': 4.46, 'S': 4.52}

def tilt_from_stats(r, pos):
    """Small stat-informed pushes to individual attributes (in rating points)."""
    t = {}
    def zc(val, mean, sd, cap=8): return clamp((val - mean) / sd * 4, -cap, cap)
    if pos == 'QB' and r.attempts >= 150:
        t['mob'] = zc(r.rushing_yards / max(r.gp, 1), 14, 12, 14); t['run'] = t['mob']
        t['dac'] = zc(r.passing_air_yards / r.attempts, 7.6, 1.0); t['arm'] = t['dac'] * 0.7
        t['dec'] = -zc(r.passing_interceptions / r.attempts, 0.023, 0.008)
        t['pkt'] = -zc(r.sacks_suffered / (r.attempts + r.sacks_suffered), 0.065, 0.02)
        t['sac'] = zc(r.completions / r.attempts, 0.645, 0.035)
    if pos == 'RB' and r.carries >= 60:
        t['elu'] = zc(r.r_brk / r.carries, 0.07, 0.03); t['pwr'] = zc(r.r_yac / r.carries, 2.0, 0.5)
        t['rec'] = zc(r.targets / max(r.gp, 1), 2.6, 1.5); t['bsec'] = -zc(r.rushing_fumbles / r.carries, 0.008, 0.006)
    if pos in ('WR', 'TE') and r.targets >= 40:
        t['hnd'] = -zc(r.c_drop / r.targets, 0.045, 0.025); t['yac'] = zc(r.receiving_yards_after_catch / max(r.receptions, 1), 4.6, 1.4)
        t['cit'] = zc(r.receiving_tds / r.targets, 0.05, 0.03) * 0.6
        t['spd'] = zc(r.c_adot, 10.5 if pos == 'WR' else 7.5, 3.0, 5)
    if pos in ('EDGE', 'DT') and r.snaps >= 300:
        t['prs'] = zc((r.d_prss + 2 * r.def_sacks) / r.snaps, 0.03 if pos == 'EDGE' else 0.018, 0.012)
        t['rdf'] = zc((r.d_comb + 2 * r.def_tackles_for_loss) / r.snaps, 0.05, 0.02) - t['prs'] * 0.3
    if pos == 'LB' and r.snaps >= 300:
        t['cov'] = zc(r.def_pass_defended / r.snaps, 0.004, 0.003); t['blz'] = zc((r.def_sacks + r.def_qb_hits * 0.5) / r.snaps, 0.004, 0.004)
        t['tck'] = -zc(r.d_mtkl / max(r.d_comb + r.d_mtkl, 20), 0.10, 0.04)
    if pos in ('CB', 'S') and r.snaps >= 300:
        t['bsk'] = zc((r.def_interceptions * 2 + r.def_pass_defended) / r.snaps, 0.012, 0.007)
        t['tck'] = -zc(r.d_mtkl / max(r.d_comb + r.d_mtkl, 20), 0.12, 0.05)
    if pos == 'K' and r.fg_att >= 10:
        t['kpw'] = zc(r.fg_long, 54, 4); t['kac'] = zc(r.fg_made / r.fg_att, 0.85, 0.06)
    if pos == 'P' and r.pt_att >= 20:
        t['ppw'] = zc(r.pt_yards / r.pt_att, 47, 2); t['pac'] = zc(r.pt_inside_20 / r.pt_att, 0.38, 0.08)
    return t

def weighted_ovr(attrs, pos, weights=None):
    w = weights or OVR_W[pos]
    return sum(attrs[k] * v for k, v in w.items()) / sum(w.values())

def make_attrs(gid, pos, target, r):
    a = {}
    tilt = tilt_from_stats(r, pos) if r is not None else {}
    for k in ATTRS[pos]:
        a[k] = target + 5.0 * hnorm(gid, k) + tilt.get(k, 0)
    for k in ATH:
        a[k] = target + ATH_BASE[pos][k] * (0.6 if k != 'awr' else 1) + 4.5 * hnorm(gid, k) + tilt.get(k, 0)
    if pos in FORTY_REF:
        a['spd'] = 78 + (ATH_BASE[pos]['spd']) * 0.9 + 3.5 * hnorm(gid, 'spd') + (target - 70) * 0.15
        a['str'] = 74 + (ATH_BASE[pos]['str']) * 1.0 + 4 * hnorm(gid, 'str') + (target - 70) * 0.2
        a['agi'] = 76 + (ATH_BASE[pos]['agi']) * 0.9 + 4 * hnorm(gid, 'agi') + (target - 70) * 0.15
        if r is not None and r.forty: a['spd'] += clamp((FORTY_REF[pos] - r.forty) / 0.09 * 3.2, -9, 9)
        if r is not None and r.bench: a['str'] += clamp((r.bench - 22) / 6 * 2.5, -5, 6)
        if r is not None and r.cone: a['agi'] += clamp((7.1 - r.cone) / 0.2 * 2, -5, 5)
    # shift skill attributes so the weighted overall hits the target
    for _ in range(3):
        diff = target - weighted_ovr(a, pos)
        skill = [k for k in ATTRS[pos]] + ['awr']
        wsum = sum(OVR_W[pos].get(k, 0) for k in skill) / sum(OVR_W[pos].values())
        if wsum <= 0: break
        for k in skill: a[k] += diff / wsum
    return {k: int(round(clamp(v, 25, 99))) for k, v in a.items()}

def age_on(bd, date=START_DATE):
    if not isinstance(bd, str): return 25.0
    b = pd.Timestamp(bd); d = pd.Timestamp(date)
    return round((d - b).days / 365.25, 1)

PEAK = {'QB': 29, 'RB': 25.5, 'FB': 27, 'WR': 26.5, 'TE': 27.5, 'OT': 28, 'OG': 28, 'C': 28.5, 'EDGE': 26.5, 'DT': 27, 'LB': 26.5, 'CB': 26, 'S': 27, 'K': 31, 'P': 31, 'LS': 31}
def potential(gid, pos, ovr, age, dval, exp):
    yrs = max(0.0, PEAK[pos] - age)
    growth = yrs * (0.8 + 1.3 * min(dval / 1500.0, 1.2)) * (0.6 + 0.8 * h01(gid, 'potg'))
    if exp == 0: growth += 1 + 3 * h01(gid, 'rook')
    growth = min(growth, 9 + 9 * h01(gid, 'potcap'))
    return int(round(clamp(ovr + growth + max(0, 2 * hnorm(gid, 'potn')), ovr, 99)))

def personality(gid, pos, age, ovr, exp):
    def t(k, base=55, sd=16): return int(round(clamp(base + sd * hnorm(gid, 'p', k), 5, 99)))
    return dict(
        leadership=t('lead', 45 + min(exp, 10) * 2.2 + (8 if pos in ('QB', 'C', 'LB', 'S') else 0)),
        workEthic=t('work', 58 + (ovr - 70) * 0.25), loyalty=t('loy', 52), greed=t('greed', 52 + (ovr - 70) * 0.2),
        winner=t('win', 50 + max(0, age - 27) * 2.5), intelligence=t('iq', 56 + (6 if pos in ('QB', 'C', 'S') else 0)),
        temperament=t('temp', 58), durability=t('dur', 62 - max(0, age - 29) * 2, 14))

# ---------------------------------------------------------------- contracts
MIN_SAL = {0: 0.885, 1: 1.005, 2: 1.075, 3: 1.145, 4: 1.215, 5: 1.215, 6: 1.215}
def min_salary(exp, year=2026):
    base = MIN_SAL.get(min(exp, 6), 1.215) if exp < 7 else 1.3
    return round(base + 0.045 * (year - 2026), 3)
PS_SAL = 0.2412  # season-long practice squad pay (18 weeks x $13.4k)

def fnum(x):
    return 0.0 if x is None or (isinstance(x, float) and math.isnan(x)) else float(x)

def build_contract(gid, exp, status):
    if gid in con_act.index and status != 'PS':
        c = con_act.loc[gid]
        yrs = []
        for s in (c.season_history if c.season_history is not None else []):
            try: y = int(s['year'])
            except Exception: continue
            if y < SEASON: continue
            base = fnum(s.get('base_salary')); pro = fnum(s.get('prorated_bonus')); rb = fnum(s.get('roster_bonus')) + fnum(s.get('per_game_roster_bonus'))
            wb = fnum(s.get('workout_bonus')); ob = fnum(s.get('option_bonus')); other = fnum(s.get('other_bonus'))
            capn = fnum(s.get('cap_number')); gtd = fnum(s.get('guaranteed_salary'))
            void = capn == 0 and fnum(s.get('cash_paid')) == 0 and y > SEASON   # listed year with no cap or cash = void/placeholder year
            if base >= 90:   # dummy salary ($99M-$500M) that marks a placeholder year meant to force a new deal: only the bonus proration is real
                void = True; base = 0.0; rb = 0.0; wb = 0.0; other = 0.0; gtd = 0.0
            if void and pro == 0: continue
            yrs.append(dict(y=y, base=round(base, 3), pro=round(pro, 3), roster=round(rb, 3), workout=round(wb + other, 3), option=round(ob, 3),
                            gtd=round(min(gtd, base + rb + wb), 3), void=bool(void)))
        if yrs:
            return dict(signed=int(c.year_signed) if not pd.isna(c.year_signed) else SEASON, years=yrs, apy=round(fnum(c.apy), 3),
                        total=round(fnum(c.value), 3), gtdTotal=round(fnum(c.guaranteed), 3), rookie=bool(exp <= 3 and fnum(c.apy) < 12 and not pd.isna(c.draft_year) and int(c.year_signed) == int(c.draft_year)),
                        ntc=False, source='real')
    if status == 'PS':
        return dict(signed=SEASON, years=[dict(y=SEASON, base=PS_SAL, pro=0, roster=0, workout=0, option=0, gtd=0, void=False)], apy=PS_SAL, total=PS_SAL, gtdTotal=0, rookie=False, ntc=False, source='ps')
    return dict(signed=SEASON, years=[dict(y=SEASON, base=min_salary(exp), pro=0, roster=0, workout=0, option=0, gtd=0, void=False)], apy=min_salary(exp), total=min_salary(exp), gtdTotal=0, rookie=False, ntc=False, source='estimated-minimum')

STATUS = {'ACT': 'A', 'INA': 'A', 'EXE': 'A', 'DEV': 'PS', 'RES': 'IR', 'CUT': 'FA'}
dp = rd('draft_picks.csv')
dp_by_gsis = dp.dropna(subset=['gsis_id']).drop_duplicates('gsis_id').set_index('gsis_id')

players = []
for _, r in w1.iterrows():
    gid = r.gsis_id
    if not isinstance(gid, str): continue
    pos = r.pos
    if pos not in ATTRS: continue
    e = ev.loc[gid]
    status = STATUS.get(r.status, 'A')
    age = age_on(r.birth_date)
    target = float(e.ovr_t)
    if status == 'FA':   # street free agents at Week 1: nobody kept them
        target = min(target, 52 + 14 * e.pct) - 2
    attrs = make_attrs(gid, pos, target, e)
    ovr = int(round(weighted_ovr(attrs, pos)))
    exp = int(e.exp)
    pl = dict(id=gid, name=r.full_name, first=r.first_name, last=r.last_name, pos=pos, team=None if status == 'FA' else r.team,
              status=status, bd=r.birth_date if isinstance(r.birth_date, str) else None, age=age,
              ht=int(r.height) if not pd.isna(r.height) else None, wt=int(r.weight) if not pd.isna(r.weight) else None,
              college=r.college if isinstance(r.college, str) else None, exp=exp, jersey=int(r.jersey_number) if not pd.isna(r.jersey_number) else None,
              ovr=ovr, pot=potential(gid, pos, ovr, age, float(e.dval), exp), attrs=attrs, pers=personality(gid, pos, age, ovr, exp))
    if gid in dp_by_gsis.index:
        d = dp_by_gsis.loc[gid]; pl['draft'] = dict(year=int(d.season), round=int(d['round']), pick=int(d.pick), team=d.team)
    elif not pd.isna(r.entry_year):
        pl['draft'] = dict(year=int(r.entry_year), round=None, pick=None, team=None)
    if status == 'IR':
        back = act_weeks.get(gid)
        pl['inj'] = dict(desc='Reserve list at start of season', returnWeek=int(back) if back and back > 1 else None, seasonEnding=not (back and back > 1) )
    if status != 'FA':
        pl['contract'] = build_contract(gid, exp, status)
    # compact real-life stat line for the profile (2025 + 2026 to date combined is in `ev`; keep 2025 season separately below)
    players.append(pl)

# real-life season stats for profiles
def season_lines(year):
    s = rd(f'stats_player_week_{year}.csv'); s = s[s.season_type == 'REG']
    keep = ['completions', 'attempts', 'passing_yards', 'passing_tds', 'passing_interceptions', 'sacks_suffered', 'carries', 'rushing_yards', 'rushing_tds',
            'receptions', 'targets', 'receiving_yards', 'receiving_tds', 'def_tackles_solo', 'def_tackle_assists', 'def_tackles_for_loss', 'def_sacks',
            'def_qb_hits', 'def_interceptions', 'def_pass_defended', 'def_fumbles_forced', 'fg_made', 'fg_att', 'pat_made', 'pat_att', 'pt_att', 'pt_yards']
    g = s.groupby('player_id')[keep].sum(); g['g'] = s.groupby('player_id').size(); g['team'] = s.groupby('player_id').team.last()
    return g
real = {}
ids = {p['id'] for p in players}
for y in (2025, 2026):
    g = season_lines(y)
    for gid, row in g.iterrows():
        if gid not in ids: continue
        d = {k: (round(float(v), 1) if isinstance(v, (int, float, np.floating, np.integer)) else v) for k, v in row.items() if not (isinstance(v, (int, float, np.floating, np.integer)) and float(v) == 0)}
        real.setdefault(gid, {})[str(y)] = d

# ---------------------------------------------------------------- schedule and history
games = rd('games.csv')
g26 = games[(games.season == SEASON) & (games.game_type == 'REG')]
schedule = [dict(id=r.game_id, week=int(r.week), date=r.gameday, time=r.gametime, home=r.home_team, away=r.away_team,
                 stadium=r.stadium if isinstance(r.stadium, str) else None, roof=r.roof if isinstance(r.roof, str) else None,
                 real=None if pd.isna(r.home_score) else [int(r.home_score), int(r.away_score)]) for _, r in g26.iterrows()]
hist = []
gh = games[(games.season >= 2016) & (games.season < SEASON) & games.home_score.notna()]
for (season), gs in gh.groupby('season'):
    reg = gs[gs.game_type == 'REG']
    for t in CUR:
        alias = {'LA': ['LA'], 'LV': ['LV', 'OAK'], 'LAC': ['LAC', 'SD']}.get(t, [t])
        hm = reg[reg.home_team.isin(alias)]; aw = reg[reg.away_team.isin(alias)]
        w = int((hm.home_score > hm.away_score).sum() + (aw.away_score > aw.home_score).sum())
        l = int((hm.home_score < hm.away_score).sum() + (aw.away_score < aw.home_score).sum())
        tie = int(len(hm) + len(aw) - w - l)
        po = gs[(gs.game_type != 'REG') & (gs.home_team.isin(alias) | gs.away_team.isin(alias))]
        best = None
        for rnd in ['WC', 'DIV', 'CON', 'SB']:
            if (po.game_type == rnd).any(): best = rnd
        sb = po[po.game_type == 'SB']
        champ = bool(len(sb) and ((sb.home_team.isin(alias) & (sb.home_score > sb.away_score)) | (sb.away_team.isin(alias) & (sb.away_score > sb.home_score))).any())
        hist.append(dict(team=t, season=int(season), w=w, l=l, t=tie, playoff=best, champion=champ))

# head coach career records from game data (since 1999)
cg = games[games.home_score.notna()]
crec = {}
for _, r in cg.iterrows():
    for coach, mine, theirs in ((r.home_coach, r.home_score, r.away_score), (r.away_coach, r.away_score, r.home_score)):
        if not isinstance(coach, str): continue
        c = crec.setdefault(coach, dict(w=0, l=0, t=0, pw=0, pl=0, first=int(r.season), last=int(r.season)))
        po = r.game_type != 'REG'
        if mine > theirs: c['pw' if po else 'w'] += 1
        elif mine < theirs: c['pl' if po else 'l'] += 1
        else: c['t'] += 1
        c['first'] = min(c['first'], int(r.season)); c['last'] = max(c['last'], int(r.season))

# ---------------------------------------------------------------- draft pick ownership
tr = rd('trades.csv')
picks = []
for season in (2027, 2028, 2029):
    own = {(t, rnd): t for t in CUR for rnd in range(1, 8)}
    tt = tr[(tr.pick_season == season)].sort_values('trade_date')
    fix = {'OAK': 'LV', 'SD': 'LAC', 'STL': 'LA', 'LAR': 'LA'}
    for _, x in tt.iterrows():
        gave = fix.get(x.gave, x.gave); rec = fix.get(x.received, x.received); rnd = int(x.pick_round)
        # find a pick in that round currently held by the giver (prefer its own)
        cands = [k for k, o in own.items() if o == gave and k[1] == rnd]
        cands.sort(key=lambda k: k[0] != gave)
        if cands: own[cands[0]] = rec
    for (orig, rnd), o in own.items():
        picks.append(dict(season=season, round=rnd, orig=orig, owner=o))

# ---------------------------------------------------------------- placeholder dead money so cap totals are plausible
dead = {}
def cap_hit_2026(c):
    y = next((v for v in c['years'] if v['y'] == SEASON), None)
    return 0 if not y else y['base'] + y['pro'] + y['roster'] + y['workout'] + y['option']
for t in CUR:
    tot = sum(cap_hit_2026(p['contract']) for p in players if p['team'] == t and 'contract' in p)
    target_used = CAP[SEASON] - (6 + 34 * h01(t, 'space'))        # leave each club $6-40M of room
    dead[t] = round(max(0.0, target_used - tot), 2)
for t in teams:
    t['deadMoney'] = {str(SEASON): dead[t['id']]}
    t['deadMoneyEstimated'] = True

pack = dict(
    meta=dict(season=SEASON, startDate=START_DATE, cap={str(k): v for k, v in CAP.items()}, built=pd.Timestamp.utcnow().strftime('%Y-%m-%d'),
              notes=['Ratings, personalities and potential are derived estimates.', 'Dead money per club is a placeholder estimate.',
                     'Contracts come from public cap data; void years, incentives and option clauses are incomplete.'],
              positions=list(ATTRS.keys()), attrs=ATTRS, ath=ATH, ovrWeights=OVR_W, minSalary=MIN_SAL, psSalary=PS_SAL),
    teams=teams, players=players, realStats=real, schedule=schedule, picks=picks, history=hist, coachRecords=crec,
    draftValues={str(int(k)): float(v) for k, v in dv['otc'].items()})
json.dump(pack, open(os.path.join(OUT, 'pack_core.json'), 'w'), separators=(',', ':'))

# ---------------------------------------------------------------- report
df = pd.DataFrame([dict(name=p['name'], pos=p['pos'], team=p['team'], status=p['status'], ovr=p['ovr'], pot=p['pot'], age=p['age']) for p in players])
print('players', len(df), df.status.value_counts().to_dict())
print(df[df.status != 'FA'].groupby('pos').ovr.describe()[['count', 'mean', 'min', 'max']].round(1))
for pos in ['QB', 'WR', 'EDGE', 'OT', 'CB', 'RB']:
    print(pos, ', '.join(f"{r['name']} {r.ovr}" for _, r in df[df.pos == pos].sort_values('ovr', ascending=False).head(12).iterrows()))
tm = df[df.status == 'A'].groupby('team').apply(lambda g: g.sort_values('ovr', ascending=False).head(30).ovr.mean()).sort_values(ascending=False)
print('top-30 avg by team:', tm.round(1).to_dict())
print('dead money placeholder', dead)
print('size MB', round(os.path.getsize(os.path.join(OUT, 'pack_core.json')) / 1e6, 2))
