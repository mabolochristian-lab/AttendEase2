PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_no TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  contact_no TEXT,
  department TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_name TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  teacher_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_code TEXT NOT NULL UNIQUE,
  course_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS section_courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL,
  course_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (section_id) REFERENCES sections(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  FOREIGN KEY (course_id) REFERENCES courses(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  UNIQUE(section_id, course_id)
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_no TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  middle_name TEXT,
  last_name TEXT NOT NULL,
  gender TEXT,
  course TEXT,
  year_level TEXT,
  email TEXT,
  contact_number TEXT,
  address TEXT,
  birth_date TEXT,
  section_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Active', 'Inactive')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (section_id) REFERENCES sections(id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (
    (role = 'ADMIN' AND teacher_id IS NULL) OR
    (role = 'TEACHER' AND teacher_id IS NOT NULL)
  ),
  teacher_id INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  section_id INTEGER NOT NULL,
  course_id INTEGER,
  attendance_date TEXT NOT NULL CHECK (
    length(attendance_date) = 10
    AND attendance_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND date(attendance_date, '+0 days') = attendance_date
  ),
  status TEXT NOT NULL
    CHECK (status IN ('Present', 'Absent', 'Late', 'Excused')),
  remarks TEXT,
  recorded_by INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  FOREIGN KEY (course_id) REFERENCES courses(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  UNIQUE(student_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_students_section ON students(section_id);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_section ON attendance(section_id);
CREATE INDEX IF NOT EXISTS idx_attendance_student ON attendance(student_id);
CREATE INDEX IF NOT EXISTS idx_section_courses_section ON section_courses(section_id);
CREATE INDEX IF NOT EXISTS idx_section_courses_course ON section_courses(course_id);

CREATE TRIGGER IF NOT EXISTS sections_teacher_required_insert
BEFORE INSERT ON sections
WHEN NEW.teacher_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'Every section must have an assigned teacher.');
END;

CREATE TRIGGER IF NOT EXISTS sections_teacher_required_update
BEFORE UPDATE OF teacher_id ON sections
WHEN NEW.teacher_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'Every section must have an assigned teacher.');
END;

CREATE TRIGGER IF NOT EXISTS users_role_teacher_insert
BEFORE INSERT ON users
WHEN (NEW.role = 'ADMIN' AND NEW.teacher_id IS NOT NULL)
  OR (NEW.role = 'TEACHER' AND NEW.teacher_id IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Teacher accounts require a teacher; administrator accounts must not have one.');
END;

CREATE TRIGGER IF NOT EXISTS users_role_teacher_update
BEFORE UPDATE OF role, teacher_id ON users
WHEN (NEW.role = 'ADMIN' AND NEW.teacher_id IS NOT NULL)
  OR (NEW.role = 'TEACHER' AND NEW.teacher_id IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Teacher accounts require a teacher; administrator accounts must not have one.');
END;

CREATE TRIGGER IF NOT EXISTS attendance_section_match_insert
BEFORE INSERT ON attendance
WHEN (SELECT section_id FROM students WHERE id = NEW.student_id) IS NOT NEW.section_id
BEGIN
  SELECT RAISE(ABORT, 'Attendance section must match the student section.');
END;

CREATE TRIGGER IF NOT EXISTS attendance_section_match_update
BEFORE UPDATE OF student_id, section_id ON attendance
WHEN (SELECT section_id FROM students WHERE id = NEW.student_id) IS NOT NEW.section_id
BEGIN
  SELECT RAISE(ABORT, 'Attendance section must match the student section.');
END;

CREATE TRIGGER IF NOT EXISTS attendance_date_valid_insert
BEFORE INSERT ON attendance
WHEN length(NEW.attendance_date) <> 10
  OR NEW.attendance_date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  OR date(NEW.attendance_date, '+0 days') IS NOT NEW.attendance_date
BEGIN
  SELECT RAISE(ABORT, 'Attendance date must be a valid calendar date in YYYY-MM-DD format.');
END;

CREATE TRIGGER IF NOT EXISTS attendance_date_valid_update
BEFORE UPDATE OF attendance_date ON attendance
WHEN length(NEW.attendance_date) <> 10
  OR NEW.attendance_date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  OR date(NEW.attendance_date, '+0 days') IS NOT NEW.attendance_date
BEGIN
  SELECT RAISE(ABORT, 'Attendance date must be a valid calendar date in YYYY-MM-DD format.');
END;

CREATE TRIGGER IF NOT EXISTS attendance_course_assignment_insert
BEFORE INSERT ON attendance
WHEN NEW.course_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM section_courses
    WHERE section_id = NEW.section_id AND course_id = NEW.course_id
  )
BEGIN
  SELECT RAISE(ABORT, 'Attendance course must be assigned to the section.');
END;

CREATE TRIGGER IF NOT EXISTS attendance_course_assignment_update
BEFORE UPDATE OF section_id, course_id ON attendance
WHEN NEW.course_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM section_courses
    WHERE section_id = NEW.section_id AND course_id = NEW.course_id
  )
BEGIN
  SELECT RAISE(ABORT, 'Attendance course must be assigned to the section.');
END;

CREATE VIEW IF NOT EXISTS view_student_sections AS
SELECT s.id AS student_id, s.student_no, s.first_name, s.last_name,
       sec.id AS section_id, sec.section_name, sec.grade_level
FROM students s
JOIN sections sec ON sec.id = s.section_id;

CREATE VIEW IF NOT EXISTS view_teacher_sections AS
SELECT t.id AS teacher_id, t.employee_no, t.first_name, t.last_name,
       sec.id AS section_id, sec.section_name, sec.grade_level
FROM teachers t
JOIN sections sec ON sec.teacher_id = t.id;

CREATE VIEW IF NOT EXISTS view_section_courses AS
SELECT sec.id AS section_id, sec.section_name,
       c.id AS course_id, c.course_code, c.course_name
FROM section_courses sc
JOIN sections sec ON sec.id = sc.section_id
JOIN courses c ON c.id = sc.course_id;
