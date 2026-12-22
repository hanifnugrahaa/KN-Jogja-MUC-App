"""Generate a reviewed historical import; source snapshots and SQL stay in .local files.

Run from the repository root. The staging SQL includes read-only production report
snapshots; the production SQL requires those original reports and catalog to exist.
"""
import csv
import json
import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path('tmp')


def load(name):
    return json.loads((ROOT / f'historical-{name}.local').read_text(encoding='utf-8-sig'))


def literal(value):
    if value is None:
        return 'null'
    if isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False)
    return "'" + str(value).replace("'", "''") + "'"


modules = {m['name']: m for m in load('muc_modules') if m['active']}
teachers = {t['name'] for t in load('muc_teachers') if t['active']}
private = load('muc_private_evaluations')
shared = {r['id']: r for r in load('muc_shared_evaluations')}
assert len(private) == len(shared) == 21 and {r['id'] for r in private} == set(shared)
learning_aliases = {
    'JK 8-12 Roblox I': 'Roblox I', 'JK 8-12 Roblox II': 'Roblox II',
    'JK 8-12 2D Games & AI': '2D Games and AI', 'JK 12-16 Backend': 'Web: Back End',
    'JK 8-12 Website Development': 'Website Development', 'LK GA': 'Games & Apps',
    'HC JK 12-16 AI Fitness Lab': 'HC AI Fitness Lab',
    'HC JK 12-16 Clean Air Founders': 'HC Clean Air Founders',
    'HC LK 4-7 Orangutan Rescue': 'HC Orangutan Rescue',
    'HC JK 8-12 Roblox Padel Arena': 'HC Roblox Padel Arena',
}
teacher_aliases = {'ahsan': 'Mr Ahsan', 'karin': 'Ms Karin',
                   'luthfi ardinata': 'Mr Luthfi', 'luthfi ardinata firman': 'Mr Luthfi'}
general = {'Effective Teaching', 'Inclusive Teaching Mastery', 'KN Advance Product Knowledge', 'Teacher Guidelines'}
evidence = defaultdict(list)
review = []
with (ROOT / 'historical-learning.csv.local').open(encoding='utf-8-sig', newline='') as file:
    for row_no, row in enumerate(csv.DictReader(file), 2):
        teacher = teacher_aliases[row['Name'].strip().lower()]
        assert teacher in teachers
        module = row['Module']
        lesson = row['Lesson']
        timestamp = datetime.strptime(row['Timestamp'], '%m/%d/%Y %H:%M:%S').isoformat() + '+07:00'
        links = re.findall(r'https://(?:drive|docs)\.google\.com/\S+', row['Upload your Project File here'])
        assert len(links) == 1 and len(links[0]) <= 2048
        link = links[0]
        if module in general:
            review.append((row_no, teacher, module, lesson, 'General Training already recognized'))
            continue
        module = learning_aliases[module]
        assert module in modules
        if module.startswith('HC '):
            if lesson not in ('Day 1', 'Day 2'):
                review.append((row_no, teacher, module, lesson, 'Ambiguous HC; use historical MUC result'))
                continue
        else:
            assert re.fullmatch(r'Lesson (?:[1-9]|1[0-9]|20)', lesson)
            lesson = lesson.replace('Lesson ', 'L')
        evidence[teacher, module, lesson].append((timestamp, link, row_no))
        review.append((row_no, teacher, module, lesson, 'Import evidence'))

report_aliases = {
    'LK 4-7 Orangutan Rescue': 'HC Orangutan Rescue', 'Python First': 'Python: First',
    'Website Dev & Ai': 'Web: Front End', 'JavaScript': 'Web: Back End',
    'Computer Programming L1-L5': 'Computer Programming',
    'Games and Apps L1-4': 'Games & Apps', 'Games and App L1-L4': 'Games & Apps',
    'Webdev 8-12 L9-12': 'Website Development', 'Webdev 8-12 L13-14': 'Website Development',
    'Vibe Coding Web Creation / L9-L12': 'Website Development',
    'Vibe Coding Web Creation / L13-L14': 'Website Development',
}
groups = [(1, 4), (5, 8), (9, 12), (13, 17), (18, 20)]
weights = dict(preparation=10, opening=10, technical=20, delivery=20,
               communication=10, interaction=15, management=10, closing=5)
grants = defaultdict(list)
for report in private:
    info = report['evaluation']
    assert info['candidate'] in teachers
    module = report_aliases.get(info['topic'], info['topic'])
    assert module in modules
    ratings = info['ratings']
    assert set(ratings) == set(weights) and all(type(v) is int and 1 <= v <= 5 for v in ratings.values())
    score = sum(ratings[k] * w // 5 for k, w in weights.items())
    assert score >= 60
    assert shared[report['id']]['evaluation']['ratings'] == ratings
    lesson = info.get('lesson') or info['topic']
    if module.startswith('HC '):
        matches = ['Day 1-2']
    elif lesson == 'Trial':
        matches = ['Trial']
    else:
        # The old topic can include age ranges; only explicit L-prefixed lesson/range is relevant.
        match = re.search(r'\bL(\d+)\s*(?:-\s*L?(\d+))?', lesson)
        assert match, (module, lesson)
        start = int(match[1]); end = int(match[2] or start)
        assert 1 <= start <= end <= 20
        matches = [f'L{a}-L{b}' for a, b in groups if start <= b and end >= a]
    for group in matches:
        grants[info['candidate'], module, group].append((info['date'], report['id'], score, info['topic'], lesson))

assert len(review) == 76
assert len(evidence) == 49

def generate(staging):
    sql = ['begin;', "set local standard_conforming_strings=on;", 'create temporary table import_learning(teacher text,module text,unit text,submitted timestamptz,drive text,source_row int);',
           'create temporary table import_report_snapshot(id uuid primary key,evaluation jsonb);',
           'create temporary table import_grants(teacher text,module text,lesson_group text,report_id uuid,report_date date,score int,reason text);']
    for report in private:
        sql.append(f"insert into import_report_snapshot values ({literal(report['id'])},{literal(report['evaluation'])});")
    for name, data in modules.items():
        if staging:
            sql.append(f"insert into public.muc_modules(id,name,track,age_range) values ({literal(data['id'])},{literal(name)},{literal(data['track'])},{literal(data['age_range'])}) on conflict do nothing;")
    if staging:
        for report in private:
            values = ','.join(literal(report[key]) for key in ('id', 'saved_at', 'evaluation', 'thresholds'))
            sql.append(f"insert into public.muc_private_evaluations(owner_id,id,saved_at,evaluation,thresholds) select id,{values} from auth.users where email='hanif.ardiyanta@kodingnext.com' on conflict do nothing;")
        for report in shared.values():
            values = ','.join(literal(report[key]) for key in ('id', 'teacher_email', 'evaluation', 'thresholds', 'shared_at'))
            sql.append(f"insert into public.muc_shared_evaluations(id,teacher_email,evaluation,thresholds,shared_at,is_public) values ({values},true) on conflict do nothing;")
    for key, versions in evidence.items():
        for stamp, link, row in versions:
            sql.append('insert into import_learning values (' + ','.join(map(literal, (*key, stamp, link, row))) + ');')
    for key, reports in grants.items():
        # Earliest evidence of passing establishes the effective date; preserve all source IDs in the reason.
        reports.sort()
        date, report_id, score, *_ = reports[0]
        reason = 'Historical MUC; Coordinator-approved alias/group mapping. Sources: ' + '; '.join(
            f'{r[1]} ({r[0]}, {r[2]}/100, {r[3]}, {r[4]})' for r in reports)
        sql.append('insert into import_grants values (' + ','.join(map(literal, (*key, report_id, date, score, reason))) + ');')
    # Ensure all catalog entries are present and initialize the standard curricula.
    sql.append('create temporary table import_catalog(name text,category text);')
    for name in modules:
        category = 'hc' if name.startswith('HC ') else 'regular'
        sql.append(f"insert into import_catalog values ({literal(name)}, {literal(category)});")
    sql.append(Path('supabase/maintenance/historical_learning_import_body.sql').read_text(encoding='utf-8'))
    return '\n'.join(sql) + '\ncommit;\n'


for staging in (True, False):
    target = ROOT / ('historical-import-staging.sql.local' if staging else 'historical-import-production.sql.local')
    target.write_text(generate(staging), encoding='utf-8')

print(f'{len(review)} learning response rows; {sum(len(v) for v in evidence.values())} mapped responses; '
      f'{len(evidence)} unique learning units; {len(grants)} distinct teacher/module/group grants; '
      f'{sum(len(v) for v in grants.values())} report-group links')
for key, sources in sorted(grants.items()):
    print(' | '.join((*key, str(len(sources)))))
