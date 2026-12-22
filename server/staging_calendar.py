"""Run only against the isolated staging DB with an explicit test recipient."""
import argparse
import base64
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from html import escape
import json
import re
import time
from uuid import UUID

import requests
from staging_google import OFFICE, refresh
from staging_mail import query

EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
WIB = timezone(timedelta(hours=7))
PARAMS = {"sendUpdates": "all", "conferenceDataVersion": 1}


def date(value):
    return datetime.fromisoformat(value).astimezone(WIB)


def period(value):
    start = date(value)
    return start.strftime("%a, %d %b %Y · %H:%M") + (start + timedelta(hours=2)).strftime("–%H:%M WIB")


def event(job):
    eid = "abc" + UUID(job["booking"]).hex
    starts = date(job["starts"])
    group = job["group_code"]
    title = f"[STAGING] MUC · {job['teacher']} · {job['module']} {group} · {job['mode']}"
    data = dict(id=eid, summary=" ".join(title.splitlines()),
        start=dict(dateTime=starts.isoformat(), timeZone="Asia/Jakarta"),
        end=dict(dateTime=(starts+timedelta(hours=2)).isoformat(), timeZone="Asia/Jakarta"),
        description=f"""Hi {escape(job['teacher'])},

Thank you for booking your mock teaching session. Please review the lesson plans for every lesson in {escape(group)} and make sure you understand the learning objectives, activities and teaching materials. We'll select one lesson during the session.

Looking forward to seeing you teach!

Mr Hanif
Coordinator Teacher · Koding Next Yogyakarta

Staging test only. No attendance required.""",
        attendees=[dict(email=job["email"])], guestsCanInviteOthers=False,
        extendedProperties={"private": {"knStaging":job["booking"], "change":str(job["id"])}})
    if job["mode"] == "Online":
        data["conferenceData"] = {"createRequest":{"requestId":eid, "conferenceSolutionKey":{"type":"hangoutsMeet"}}}
    else:
        data["location"] = "Koding Next Yogyakarta"
    return data


def call(method, url, **kwargs):
    response = requests.request(method, url, timeout=25, **kwargs)
    if response.status_code in (404,410) and method == "GET":
        return None
    if not response.ok:
        try:
            print("Google", response.status_code, response.json()["error"]["errors"][0]["reason"], flush=True)
        except (ValueError, KeyError, IndexError, TypeError):
            print("Google", response.status_code, flush=True)
    response.raise_for_status()
    return response.json() if response.content else {}


def sync(job, headers):
    data = event(job)
    url = EVENTS + "/" + data["id"]
    current = call("GET", url, headers=headers)
    if current and current.get("status") == "cancelled":
        current = None
    if current and current.get("extendedProperties",{}).get("private",{}).get("knStaging") != job["booking"]:
        raise ValueError("Not a staging event")
    if job["action"] == "Cancelled":
        if current:
            call("DELETE", url, headers=headers, params={"sendUpdates":"all"})
        return {}
    if not current:
        current = call("POST", EVENTS, headers=headers, params=PARAMS, json=data)
    elif current["extendedProperties"]["private"].get("change") != str(job["id"]):
        patch = {k:data[k] for k in ("start","end","extendedProperties")}
        current = call("PATCH", url, headers=headers, params=PARAMS, json=patch)
    if job["mode"] == "Online" and not current.get("hangoutLink"):
        raise RuntimeError("Waiting for Meet")
    return current


def confirmation(job):
    msg = EmailMessage()
    msg["From"] = OFFICE
    msg["To"] = OFFICE
    msg["Subject"] = job["action"] + " · " + event(job)["summary"]
    msg["Message-ID"] = f"<kn-staging-{job['booking']}-{job['id']}@kodingnext.com>"
    lines = ["Hi Mr Hanif,", "", msg["Subject"], period(job["starts"])]
    if job["previous_start"]:
        lines.append("Previously: " + period(job["previous_start"]))
    if job["action"] != "Cancelled":
        lines.extend([job["meet"] or "Koding Next Yogyakarta",job["calendar_url"]])
    lines.extend(["","This is a staging test. No attendance required."])
    msg.set_content("\n".join(lines))
    return {"raw":base64.urlsafe_b64encode(msg.as_bytes()).decode()}


def run(recipient):
    row = query("""
    with next_job as (
      select c.id, t.name as teacher,m.name as module,b.mode,b.group_code,u.email
      from muc_management.calendar_changes c
      join muc_management.muc_bookings b on b.id=c.booking
      join public.muc_teachers t on t.id=b.teacher_id
      join auth.users u on u.id=b.booked_by and u.email_confirmed_at is not null
      join muc_management.curriculum_versions v on v.id=b.version_id
      join public.muc_modules m on m.id=v.module_id
      where c.sent_at is null and c.retry_at<=now()
       and not exists(select from muc_management.calendar_changes prev where prev.booking=c.booking
         and prev.id<c.id and prev.synced_at is null)
      order by c.id limit 1 for update of c skip locked
    ), claimed as (
      update muc_management.calendar_changes c set retry_at=now()+interval '2 minutes',attempts=attempts+1
      from next_job j where j.id=c.id returning c.*,j.teacher,j.module,j.mode,j.group_code,j.email
    ) select row_to_json(c) from claimed c;
    """)
    if not row:
        return False
    job = json.loads(row)
    key = int(job["id"])
    try:
        if job["email"] != recipient or not re.fullmatch(r"[\w.+-]+@[\w.-]+",recipient):
            raise PermissionError("Recipient outside test")
        headers = {"Authorization":"Bearer "+refresh()}
        if not job["synced_at"]:
            current = sync(job, headers)
            job.update(meet=current.get("hangoutLink"), calendar_url=current.get("htmlLink"))
            values = json.dumps([job["meet"],job["calendar_url"]]).replace("'","''")
            query(f"""update muc_management.calendar_changes set synced_at=now(),failure=null,
              meet='{values}'::jsonb->>0,calendar_url='{values}'::jsonb->>1 where id={key}""")
        call("POST", SEND, headers=headers, json=confirmation(job))
        query(f"update muc_management.calendar_changes set sent_at=now(),failure=null where id={key}")
        print(key, job["action"], job["mode"], "synced", flush=True)
    except Exception as exc:
        delay = min(900, 5 * 2**min(job["attempts"],8))
        query(f"""update muc_management.calendar_changes set failure='Sync pending',
            retry_at=now()+interval '{delay} seconds' where id={key}""")
        print(key,type(exc).__name__,flush=True)
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--recipient",required=True)
    parser.add_argument("--once",action="store_true")
    args = parser.parse_args()
    while True:
        run(args.recipient)
        if args.once:
            break
        time.sleep(5)
