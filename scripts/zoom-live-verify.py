"""Compare a safeguarded meeting with the post-release SQLite state."""
import json
import os
import sqlite3
import sys

directory = sys.argv[1]
if not directory.startswith("/app/data/zoom-live-backup-") or "/" in directory[len("/app/data/"):]:
    raise RuntimeError("Invalid backup directory")
with open(os.path.join(directory, "attendance-state.json"), encoding="utf-8") as snapshot:
    previous = json.load(snapshot)
database = sqlite3.connect("file:/app/data/prod.db?mode=ro", uri=True, timeout=20)
try:
    row = database.execute('SELECT value FROM "AppPreference" WHERE key = ?', ("zoom:live-state",)).fetchone()
    if not row:
        raise RuntimeError("Live attendance state missing")
    current = json.loads(row[0])
finally:
    database.close()

old_meeting = previous.get("currentMeeting") or {}
new_meeting = current.get("currentMeeting") or {}
same_meeting = bool(new_meeting.get("isLive") and old_meeting.get("meetingUUID") == new_meeting.get("meetingUUID"))
old_ids = {item.get("user_id") for item in old_meeting.get("participants") or []}
new_ids = {item.get("user_id") for item in new_meeting.get("participants") or []}
def overrides(state):
    return {(group.get("groupId"), item.get("phone"), item.get("zoomName"))
            for group in state.get("manualOverrides") or [] for item in group.get("overrides") or []}
missing_participants = len(old_ids - new_ids)
missing_matches = len(overrides(previous) - overrides(current))
print(json.dumps({"sameLiveMeeting": same_meeting, "missingParticipants": missing_participants,
                  "missingManualMatches": missing_matches, "currentParticipants": len(new_ids)}))
if not same_meeting or missing_participants or missing_matches:
    sys.exit(1)
