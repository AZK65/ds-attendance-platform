# Zoom attendance participant

The separate Linux Meeting SDK worker joins the configured school room as
`Qazi (Attendance)` and sends roster observations to the app's authenticated
SDK roster endpoint. It does not record media. The authorizing Zoom user must
be present in the meeting; the host may need to admit the participant.

The worker checks the meeting number and instance UUID before submitting a
snapshot. Snapshots add positive observations and do not replace webhook data
or manual matches. Zoom join, leave, and rename events update the live
unmatched list immediately, with a periodic snapshot as a fallback. The list
is hidden when sync is unavailable, rather than claiming an old roster is live.
Device-only/unknown names still need manual matching.
Observed times represent the first and last SDK sightings, not exact join and
leave times. The attendance page warns when roster sync is unavailable.

Runtime credentials, the meeting passcode, and the app's internal secret live
in the root-only encrypted vault under `/var/lib/qazi-zoom-attendance`. The
vault key is on the same host, so this does not protect against root access or
a full-host compromise. The worker allowlist is in
`/etc/qazi-zoom-attendance.conf`; the service is
`qazi-zoom-attendance.service`. The container image is
`qazi-zoom-attendance:1.1.0` and must be built from the licensed Linux Meeting
SDK archive supplied separately; the archive is not included in this repo.
The SDK container uses Docker's `none` log driver so its stdout roster cannot
be persisted in container logs; attendance matching also avoids logging names.

For an active incident, inspect service status without dumping Zoom participant
names or credentials. Do not clear `zoom:live-state` or reset attendance to
restart the worker. Credentials shared outside the server should be rotated in
Zoom and reauthorized; do not print them or commit them.
