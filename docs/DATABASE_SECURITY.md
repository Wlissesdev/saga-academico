# SAGA — Realtime Database rules

The rules in database.rules.json implement the data paths used by the current app:
- Students can read and update their own user profile and progress records.
- Teachers can read user profiles for dashboard summaries.
- Only teacher custom claims can create/update/delete activities and communications they own.
- Authenticated users can read chat messages; users may create only their own message records.
- Only teachers can clear the chat history.
- Online presence is readable by authenticated users and writable only by its owner.
- Chat history, schedules, quiz history, generated exercises and achievements are private to each user.

## Before deploying
1. Back up the current Realtime Database.
2. In Firebase Authentication, provision custom claims role=student or role=teacher using the private operator script.
3. Test these rules in the Firebase Emulator with student A, student B, teacher and unauthenticated users.
4. Confirm any additional paths used by features not covered here; default access is denied.
5. Deploy only after staging tests: `firebase deploy --only database --project saga-1d4e2`.

Do not deploy blindly to production: a missing path in this file may stop an existing screen from working. The active Console rules are not visible from this GitHub repository.
