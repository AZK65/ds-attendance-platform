"""Make a consistent, private SQLite backup without stopping the running app."""
import json
import os
import sqlite3
import tempfile

directory = tempfile.mkdtemp(prefix="zoom-live-backup-", dir="/app/data")
destination = os.path.join(directory, "database.db")
fd = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
os.close(fd)
source = sqlite3.connect("file:/app/data/prod.db?mode=ro", uri=True, timeout=20)
backup = sqlite3.connect(destination, timeout=20)
try:
    source.backup(backup, pages=128, sleep=0.05)
    if backup.execute("PRAGMA quick_check").fetchone()[0] != "ok":
        raise RuntimeError("Backup integrity check failed")
    row = backup.execute('SELECT value FROM "AppPreference" WHERE key = ?', ("zoom:live-state",)).fetchone()
    if not row:
        raise RuntimeError("No persisted live attendance state")
    state = json.loads(row[0])
    meeting = state.get("currentMeeting") or {}
    if not meeting.get("isLive") or not meeting.get("meetingUUID"):
        raise RuntimeError("No identified live meeting in persisted state")
    state_path = os.path.join(directory, "attendance-state.json")
    fd = os.open(state_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        output.write(row[0])
        output.flush()
        os.fsync(output.fileno())
    print(json.dumps({
        "backupDirectory": directory,
        "live": True,
        "participants": len(meeting.get("participants") or []),
        "manualMatches": sum(len(group.get("overrides") or []) for group in state.get("manualOverrides") or []),
    }))
finally:
    backup.close()
    source.close()
