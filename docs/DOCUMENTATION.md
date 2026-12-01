# AttendEase

## 1. Project Definition

The system centralizes student, teacher, section, course, section-course, attendance, and user records for one school. It replaces manual recordkeeping with persistent SQLite storage and role-based web access.

## 2. Scope

Included: all core modules listed in the master prompt. Excluded: LMS, payments, parent portal, mobile application, and multi-school management.

## 3. Technology

The existing application uses Node.js, Express, SQLite (`better-sqlite3`), and a browser-based interface. The database is stored in `database/school.db`; the server applies the schema and performs additive upgrades at startup.

## 4. Business Rules

- A student belongs to exactly one section.
- Each section has exactly one assigned teacher.
- A teacher may handle multiple sections.
- Courses are assigned to sections through `section_courses`.
- Attendance belongs to an existing student and that student's section at the time it is recorded.
- A course on an attendance record must be assigned to that section.
- `(student_id, attendance_date)` is unique.
- Status values are Present, Absent, Late, or Excused.
- Foreign-key restricted deletion prevents orphaned records.

## 5. Entities and Relationships

```mermaid
erDiagram
  TEACHER ||--o{ SECTION : handles
  SECTION ||--o{ STUDENT : contains
  SECTION }o--o{ COURSE : assigns
  STUDENT ||--o{ ATTENDANCE : has
  COURSE o|--o{ ATTENDANCE : may_apply_to
  USER o|--o| TEACHER : may_belong_to
  USER ||--o{ ATTENDANCE : records
```

- Teacher 1:M Section
- Section 1:M Student
- Section M:N Course through SectionCourse
- Student 1:M Attendance
- Course 1:M Attendance, optional
- User 1:M Attendance
- User 0/1:1 Teacher

## 6. Normalization

- 1NF: all entity attributes are atomic; repeating student, course, and attendance data is separated into rows and tables.
- 2NF: non-key attributes depend on the full primary key. The SectionCourse composite relationship is represented by its own surrogate key plus a UNIQUE(section_id, course_id).
- 3NF: names and identifiers are stored in their owning entities; reporting joins resolve them without transitive duplicate fields.

## 7. Data Dictionary

| Table | Key fields | Important constraints |
|---|---|---|
| teachers | id PK, employee_no UNIQUE | required name and email; optional contact_no and department |
| sections | id PK, teacher_id FK | default data has one BSIT 3A row at ID 1; schema still allows intentional repeated names; assigned teacher required |
| courses | id PK, course_code UNIQUE | required course name |
| section_courses | id PK, section_id FK, course_id FK | UNIQUE(section_id, course_id) |
| students | id PK, student_no UNIQUE, section_id FK | profile fields include middle_name, gender, course, year_level, email, contact_number, and address; status CHECK; created_at and updated_at timestamps |
| users | id PK, username UNIQUE, teacher_id FK | role/teacher relationship CHECK; bcrypt password hash; is_active |
| attendance | id PK, student_id FK, section_id FK, course_id FK, recorded_by FK | remarks; valid date CHECK/trigger; section/student and course/section triggers; status CHECK; UNIQUE(student_id, attendance_date) |

The existing schema uses `id`/`student_id` and snake_case names for compatibility with the application. These correspond to the requested `StudentID`/`AttendanceID`, `StudentNumber`, `AttendanceDate`, `CreatedAt`, and `UpdatedAt` fields.
Student `id`, `first_name`, `last_name`, `gender`, `birth_date`, `contact_number`, `address`, and `section_id` map to `StudentID`, `FirstName`, `LastName`, `Gender`, `BirthDate`, `ContactNumber`, `Address`, and `SectionID`.
Teacher `id`, `first_name`, `last_name`, `email`, and `contact_no` correspond to `TeacherID`, `FirstName`, `LastName`, `Email`, and `ContactNo`.

## 8. Security

Passwords use bcrypt. Login uses server-side sessions. Protected APIs require authentication; the teacher directory is readable to signed-in users, while teacher changes and other administrative CRUD/user management require the `ADMIN` role. SQL values are parameterized or use SQLite prepared statements. The demo administrator is not seeded; an administrator is created through the one-time setup form protected by the server-only `ADMIN_SETUP_KEY`. Existing demo admin rows are disabled rather than deleted when referenced by historical attendance, and are hidden from administrator account listings.

Public registration creates a teacher profile and a `TEACHER` account in one transaction. New accounts can sign in immediately but have no section access until an administrator assigns them to a section. Registration validates required fields, email, password length, and unique employee number, email, and username. The first administrator is provisioned with the server-only setup key; the setup endpoint closes once an active administrator exists.

## 9. Attendance Data Flow

The UI loads students enrolled in the selected section and the existing records for that date, including remarks. The API validates the section, date, optional section-course assignment, each student, and each status. A database transaction writes the batch using a prepared `INSERT ... ON CONFLICT(student_id, attendance_date) DO UPDATE`; this preserves the unique daily record and reports how many entries were created or updated. Any invalid student or relationship rolls back the full batch.

The database independently enforces the valid calendar-date format, allowed statuses, foreign keys, student/section match, optional course/section assignment, and one attendance row per student/date.

The main write and duplicate-check statements are:

```sql
SELECT id, section_id FROM students WHERE id = ?;
SELECT id FROM attendance WHERE student_id = ? AND attendance_date = ?;
INSERT INTO attendance
  (student_id, section_id, course_id, attendance_date, status, remarks, recorded_by)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(student_id, attendance_date)
DO UPDATE SET status = excluded.status,
              remarks = excluded.remarks,
              section_id = excluded.section_id,
              course_id = excluded.course_id,
              recorded_by = excluded.recorded_by,
              updated_at = datetime('now');
```

## 10. Testing Table
## 9. Testing Table

| Test Case ID | Test Description | Input | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-01 | Administrator setup and login | configured setup key, new credentials | Dashboard access; setup locked after use | Verified by API test | Passed |
| TC-02 | Login invalid | wrong / wrong | 401 error | 401 verified by automated test | Passed |
| TC-03 | Add student | valid unique fields | Student inserted and listed from database | Verified by automated CRUD test | Passed |
| TC-04 | Edit student | changed valid fields | Student updated | Verified by automated CRUD test | Passed |
| TC-05 | Duplicate student prevention | existing student number | 409 conflict; no duplicate insert | Verified by automated validation test | Passed |
| TC-06 | Delete student | existing student with no attendance | Deleted and no longer listed | Verified by automated CRUD test | Passed |
| TC-07 | Section assignment | valid section and teacher | Section inserted with teacher link | Verified by automated test | Passed |
| TC-08 | Course assignment | valid section and course | Assignment inserted, listed, and removed | Verified by automated test | Passed |
| TC-09 | Record attendance | valid roster and assigned course | Database row inserted and returned in history | Verified by automated API test | Passed |
| TC-10 | Duplicate attendance prevention | same student/date | Existing record updated transactionally | Verified by automated API test; record count unchanged | Passed |
| TC-11 | Unauthorized role action | teacher creates a student | 403 forbidden | 403 verified by automated test | Passed |
| TC-12 | Missing fields | blank required value | 400 validation error | 400 verified by automated test | Passed |
| TC-13 | Invalid attendance status | unknown status | 400 validation error | Verified by automated test | Passed |
| TC-14 | Reports | date and section filters | Database-calculated summary | 200 and calculated summary verified | Passed |
| TC-15 | Required section teacher | create section without teacher | 400 validation error | Verified by automated test | Passed |
| TC-16 | Invalid attendance calendar date | 2026-02-30 | API rejects invalid dates; database rejects invalid inserts | Verified by API and database tests | Passed |
| TC-17 | Atomic attendance batch | one valid and one wrong-section student | rollback all records | Verified by automated test | Passed |
| TC-18 | Teacher section authorization | teacher requests another section's courses | 403 forbidden | Verified by automated test | Passed |
| TC-19 | Teacher CRUD | valid, duplicate, updated, then removed teacher | Persisted values and clear duplicate conflict | Verified by automated CRUD test | Passed |
| TC-20 | Course CRUD | invalid, duplicate, create, update, and delete | Validation and database updates reported | Verified by automated CRUD test | Passed |
| TC-21 | User management | create, duplicate, reset password, and delete | Hashed credentials and clear duplicate conflict | Verified by automated test | Passed |
| TC-22 | Missing/repeated attendance students | unknown student and repeated ID in one batch | Reject without duplicate or partial writes | Verified by automated test | Passed |
| TC-23 | Attendance course assignment | course not assigned to section | Reject and persist no attendance | Verified by automated test | Passed |
| TC-24 | Attendance authorization | anonymous and unassigned teacher submissions | 401/403; no record written | Verified by automated test | Passed |

## 11. Setup and Maintenance

Run `npm.cmd install`, then `npm.cmd start`. The server creates `database/school.db` if it does not exist and upgrades older schemas additively without deleting records. To use another database file, set `DB_FILE` in the server environment before starting the app. Run `npm.cmd test` for API verification; the tests use an isolated temporary database. Back up `database/school.db` before destructive operations. Replace demo credentials and configure `SESSION_SECRET` before production use.
