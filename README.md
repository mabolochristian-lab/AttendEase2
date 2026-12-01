# AttendEase

## Stack

- Node.js and Express
- SQLite through `better-sqlite3`
- HTML, CSS, and vanilla JavaScript
- Session authentication and `bcryptjs` password hashing

The existing application uses Node.js, Express, and SQLite; the database integration follows that stack.

## Run

1. Open a terminal in this folder.
2. Run `npm.cmd install`.
3. Run `npm.cmd start`.
4. Open `http://localhost:3000`.

The SQLite database is created automatically at `database/school.db`. The schema is applied at startup; demo teacher and school records are inserted only when the database has no users. No administrator account is seeded.

The database contains `students`, `attendance`, `teachers`, `sections`, `courses`,
`section_courses`, and `users`. Student profiles include middle name, gender,
course, year level, email, contact number, address, and timestamps. Attendance stores
remarks and enforces one record per student per date. On startup, existing
databases are migrated additively; student and attendance records are retained.
Set `DB_FILE` to use a different SQLite file. The schema for a new database is
in [`database/schema.sql`](database/schema.sql).

Set `SESSION_SECRET` to a long random value when running persistently. If omitted, the app generates an unpredictable secret for that server process, so existing sessions expire after restart.

## Seeded teacher account

- Teacher: `teacher1` / `teacher123`

Change the demo teacher password before using this system for real records.

To create the administrator, set a private `ADMIN_SETUP_KEY` in the server environment and restart the app. When no active administrator exists, use **Set up administrator** on the login page and enter that key with the new administrator username and password. Setup is then locked until no active administrator remains. For example, in PowerShell, set `$env:ADMIN_SETUP_KEY` before running `npm.cmd start`; do not store the key in frontend files or commit it.

## Features

- Login and role-based authorization
- Teacher self-registration; administrators assign new teachers to sections
- All signed-in users can view the teacher directory; only administrators can change teacher records
- Student, teacher, section, course, and section-course CRUD
- Student profile fields persisted in SQLite
- Daily attendance recording and updating
- Attendance remarks, history, and reports persisted in SQLite
- Print-friendly reports
- Dashboard summaries
- Administrator user management
- SQLite constraints, foreign keys, indexes, views, transactions, and seed data

Run `npm.cmd test` to execute the API tests. Tests use an isolated temporary database and do not modify school records.
