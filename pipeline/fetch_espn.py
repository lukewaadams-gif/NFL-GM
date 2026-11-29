"""Download FBS rosters from ESPN's public site API (cached under raw/espn). Polite: one request at a time with a delay."""
import json, os, time, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, 'raw', 'espn')
UA = 'nfl-gm-sim-research/0.1'
def get(url, path, delay=0.35):
    if os.path.exists(path) and os.path.getsize(path) > 50: return json.load(open(path))
    r = subprocess.run(['curl', '-sL', '--max-time', '40', '-A', UA, '-o', path, '-w', '%{http_code}', url], capture_output=True, text=True)
    time.sleep(delay)
    if r.stdout.strip() != '200':
        try: os.remove(path)
        except OSError: pass
        return None
    try: return json.load(open(path))
    except Exception: return None
teams = get('https://site.api.espn.com/apis/site/v2/sports/football/college-football/teams?limit=1000&groups=80', os.path.join(D, 'teams_fbs.json'))
tl = [t['team'] for t in teams['sports'][0]['leagues'][0]['teams']]
print('teams', len(tl))
ok = 0
for t in tl:
    r = get(f"https://site.api.espn.com/apis/site/v2/sports/football/college-football/teams/{t['id']}/roster?limit=300", os.path.join(D, f"roster_{t['id']}.json"))
    ok += r is not None
print('rosters ok', ok)
