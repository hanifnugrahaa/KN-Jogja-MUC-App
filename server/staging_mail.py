"""Local staging only. Start Mailpit on localhost SMTP 54386 before running."""
import json
import smtplib
import subprocess
import time
from email.message import EmailMessage
from uuid import UUID


def query(sql):
    return subprocess.check_output([
        "docker", "exec", "supabase_db_kn-muc-staging", "psql", "-U", "postgres",
        "-At", "-v", "ON_ERROR_STOP=1", "-c", sql
    ]).decode().strip()


def deliver():
    row = query("""
    with pending as (
      select r.assignment_id,r.revision,t.name,m.name as module,l.code,u.email
      from muc_management.refusals r
      join muc_management.assignments a on a.id=r.assignment_id
      join muc_management.teacher_access x on x.teacher_id=a.teacher_id and x.user_id=r.recipient_id
      join auth.users u on u.id=x.user_id and u.email_confirmed_at is not null
      join public.muc_teachers t on t.id=a.teacher_id and t.active
      join muc_management.learning_units l on l.id=a.unit_id
      join muc_management.curriculum_versions v on v.id=l.version_id
      join public.muc_modules m on m.id=v.module_id
      where r.sent_at is null and r.retry_at<=now()
      order by r.refused_at limit 1 for update of r skip locked
    ), claimed as (
      update muc_management.refusals r set retry_at=now()+interval '1 minute'
      from pending p where (r.assignment_id,r.revision)=(p.assignment_id,p.revision)
      returning p.*,r.reason
    ) select row_to_json(c) from claimed c;
    """)
    if not row:
        return
    item = json.loads(row)
    task = UUID(item["assignment_id"])
    version = int(item["revision"])
    msg = EmailMessage()
    msg["From"] = "Koding Next Yogyakarta <hanif.ardiyanta@kodingnext.com>"
    msg["To"] = item["email"]
    msg["Subject"] = "Revision requested — " + " ".join((item["module"] + " " + item["code"]).split())
    msg["Message-ID"] = f"<revision-{task}-{version}@staging.local>"
    msg.set_content(f"""Hi {item['name']},

Thank you for submitting your work for {item['module']} · {item['code']}.
Please review the feedback below and send a revised submission.

{item['reason']}

Open Monthly Task, select the lesson marked Revision Required, and upload your updated project or share a Google Drive link.
http://localhost:5184/teacher-management

If anything is unclear, please reach out. I'm happy to help.

Mr Hanif
Coordinator Teacher · Koding Next Yogyakarta""")
    with smtplib.SMTP("127.0.0.1", 54386, timeout=10) as smtp:
        smtp.send_message(msg)
    query(f"update muc_management.refusals set sent_at=now() where assignment_id='{task}' and revision={version}")


if __name__ == "__main__":
    while True:
        try:
            deliver()
        except (OSError, subprocess.CalledProcessError, ValueError) as error:
            print("Delivery pending:", type(error).__name__, flush=True)
        time.sleep(5)
