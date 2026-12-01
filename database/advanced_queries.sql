PRAGMA foreign_keys = ON;

-- 1. Students and their sections
SELECT s.student_no, s.first_name, s.last_name, sec.section_name
FROM students s INNER JOIN sections sec ON sec.id = s.section_id;

-- 2. Teachers and assigned sections
SELECT t.employee_no, t.first_name, t.last_name, sec.section_name
FROM teachers t LEFT JOIN sections sec ON sec.teacher_id = t.id;

-- 3. Courses assigned to sections
SELECT sec.section_name, c.course_code, c.course_name
FROM section_courses sc
INNER JOIN sections sec ON sec.id = sc.section_id
INNER JOIN courses c ON c.id = sc.course_id;

-- 4. Student count per section
SELECT sec.section_name, COUNT(s.id) AS student_count
FROM sections sec
LEFT JOIN students s ON s.section_id = sec.id
GROUP BY sec.id, sec.section_name;

-- 5. Daily attendance totals
SELECT attendance_date,
       COUNT(*) AS total,
       SUM(status = 'Present') AS present_count,
       SUM(status = 'Absent') AS absent_count,
       SUM(status = 'Late') AS late_count
FROM attendance
GROUP BY attendance_date
ORDER BY attendance_date DESC;

-- 6. Attendance percentage by student
SELECT s.student_no, s.first_name, s.last_name,
       ROUND(AVG(status IN ('Present', 'Late')) * 100, 2) AS attendance_percentage
FROM students s
LEFT JOIN attendance a ON a.student_id = s.id
GROUP BY s.id;

-- 7. Students with frequent absences
SELECT s.student_no, s.first_name, s.last_name,
       COUNT(*) AS absence_count
FROM attendance a
INNER JOIN students s ON s.id = a.student_id
WHERE a.status = 'Absent'
GROUP BY s.id
HAVING COUNT(*) >= 2
ORDER BY absence_count DESC;

-- 8. Section-level attendance summary
SELECT sec.section_name,
       COUNT(*) AS total_records,
       SUM(a.status = 'Present') AS present_count,
       SUM(a.status = 'Absent') AS absent_count,
       SUM(a.status = 'Late') AS late_count
FROM attendance a
INNER JOIN sections sec ON sec.id = a.section_id
GROUP BY sec.id, sec.section_name;

-- 9. Students with attendance below 80 percent
SELECT student_no, first_name, last_name, attendance_percentage
FROM (
  SELECT s.id, s.student_no, s.first_name, s.last_name,
         AVG(a.status IN ('Present', 'Late')) * 100 AS attendance_percentage
  FROM students s
  INNER JOIN attendance a ON a.student_id = s.id
  GROUP BY s.id
) AS student_summary
WHERE attendance_percentage < 80;

-- 10. Attendance totals within a date range
SELECT attendance_date, status, COUNT(*) AS record_count
FROM attendance
WHERE attendance_date BETWEEN '2026-01-01' AND '2026-12-31'
GROUP BY attendance_date, status
ORDER BY attendance_date, status;
