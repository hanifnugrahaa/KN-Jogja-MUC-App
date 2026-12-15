# Academic Directory spreadsheet import

Open **Scheduling → Academic Directory**, select Students, Teachers or Modules, then **Import spreadsheet**.
Download the matching CSV template, fill it in, upload, review the preview, and select **Import new records**.

## File rules

- Excel `.xlsx` or UTF-8 `.csv` (comma, semicolon or tab separated). Convert legacy `.xls` to `.xlsx` first.
- Maximum 5 MB per file and 1,000 non-empty data rows per selected sheet.
- Header in row 1, one record per row. Empty rows are ignored; preview row numbers match the source file.
- Headers are case-insensitive; spaces are treated as underscores. Use only the documented columns.
- No merged cells, timetable grids, titles above headers, or formulas. Save formula results as values before uploading.
- Names, phone numbers and other text fields must be text cells. Format phone columns as Text **before** entering numbers to preserve leading zeros.
- Select a worksheet when an Excel file contains multiple sheets. Only that worksheet is imported.
- Required fields must be populated. A name must contain letters and have at most 120 characters.
- Optional `active`: `true`, `false`, `active`, `archived`, `1` or `0`; blank means active.

## Students

| Column | Required | Meaning |
| --- | --- | --- |
| student_name | Yes | Full student name, maximum 120 characters |
| parent_name | No | Parent/guardian name, maximum 120 characters |
| phone | No | Contact number as text, maximum 40 characters |
| active | No | Active/archive status, default true |

Example:

```csv
student_name,parent_name,phone,active
Andi Pratama,Budi Pratama,081234567890,true
```

## Teachers

| Column | Required | Meaning |
| --- | --- | --- |
| teacher_name | Yes | Display name including Mr/Ms if used |
| employment_type | Yes | `part_time` or `full_time` |
| email | No | Unique login email, maximum 254 characters |
| active | No | Active/archive status, default true |

Importing a teacher with an email configures directory eligibility for teacher access. It does not create an Auth account, set a password, or send an email. Use the existing teacher first-access flow afterward.

## Modules

| Column | Required | Meaning |
| --- | --- | --- |
| module_name | Yes | Module name; age range belongs in its own column |
| category | Yes | `JK` or `LK` |
| age_range | No | LK: `4-6` or `6-8`; JK: `8-12` or `12-16`, including HC |
| active | No | Active/archive status, default true |

## Matching and saving

- New records only. Existing names match without case and repeated whitespace differences, including archived records. They are skipped, never overwritten or reactivated.
- Names are not fuzzy-matched or merged. Hassan Maliq and Hussein Maliq remain distinct. To import different people with the same name, distinguish their directory names or add them manually after checking their identity.
- Duplicate names or login emails within the file are errors. An email already assigned to another teacher is an error.
- Every row must pass validation before the import button is enabled. Download the issues CSV for source row numbers, then correct and re-upload the file.
- The server validates the batch again and saves it in one transaction. Failure rolls back the entire batch. Concurrent imports cannot duplicate the same normalized name.
- Files are read in the browser. Only validated new records are submitted to Supabase. Files are not uploaded or retained by the application.
- Coordinator access is required. Public visitors and teachers cannot use this import.
- Importing directory records does not create enrollments, schedules, attendance, class credits or compensation. Those require their own session workflow. The original colored RN timetable is not a directory-import template.

For future schedule import, use separate structured sheets for Classes and Rosters, joined by a stable `class_code`. Keep day, room, start/end time, teacher, module, term, lesson and status in separate columns; one student per roster row. This prevents timetable labels or times being mistaken for student names.
