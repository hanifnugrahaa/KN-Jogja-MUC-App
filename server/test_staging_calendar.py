import unittest
from unittest.mock import patch
from uuid import uuid4

import staging_calendar as calendar


class CalendarTest(unittest.TestCase):
    def setUp(self):
        self.job = dict(booking=str(uuid4()), id=1, starts="2026-12-18T01:00:00+00:00",
                        teacher="Teacher", module="Test", group_code="L1-L4", mode="Online",
                        action="Booked",email="teacher@example.com", previous_start=None)

    @patch("staging_calendar.call")
    def test_lifecycle(self, api):
        for mode in ["Online","Offline"]:
            job = dict(self.job,mode=mode)
            event = calendar.event(job)
            self.assertEqual(event["start"]["dateTime"],"2026-12-18T08:00:00+07:00")
            self.assertEqual(event["end"]["dateTime"],"2026-12-18T10:00:00+07:00")
            self.assertEqual(event["attendees"],[{"email":job["email"]}])
            self.assertEqual("conferenceData" in event,mode=="Online")
            if mode=="Online":
                event["hangoutLink"]="https://meet.google.com/abc-defg-hij"
            api.side_effect=[None,event]
            calendar.sync(job,{})
            self.assertEqual(api.call_args.args[0],"POST")
            self.assertEqual(api.call_args.kwargs["params"]["sendUpdates"],"all")
            api.side_effect=[event]
            calendar.sync(job,{})
            self.assertEqual(api.call_args.args[0],"GET")
            job.update(id=2,action="Rescheduled",previous_start=job["starts"],starts="2026-12-18T12:00:00+00:00")
            api.side_effect=[event,event]
            calendar.sync(job,{})
            self.assertEqual(api.call_args.args,("PATCH",calendar.EVENTS+"/"+event["id"]))
            self.assertNotIn("conferenceData",api.call_args.kwargs["json"])
            job.update(action="Cancelled",id=3)
            api.side_effect=[event,{}]
            calendar.sync(job,{})
            self.assertEqual(api.call_args.args,("DELETE",calendar.EVENTS+"/"+event["id"]))
            self.assertEqual(api.call_args.kwargs["params"]["sendUpdates"],"all")
            self.assertIn("raw",calendar.confirmation(job))

    @patch("staging_calendar.call")
    def test_unrelated_event(self, api):
        api.return_value={"id":"other"}
        with self.assertRaises(ValueError):
            calendar.sync(self.job,{})
        self.assertEqual(api.call_count,1)
