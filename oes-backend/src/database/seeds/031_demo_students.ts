import type { Kysely } from 'kysely';

import { ScryptPasswordHasher } from '../../common/security/password.js';
import { readAgeCutoffDate } from '../../modules/auth/age-basis.js';
import {
  calculateAge,
  checkDateOfBirth,
  GENDERS,
  REGISTRATION_TIME_ZONE,
  todayInTimeZone,
} from '../../modules/auth/registration.rules.js';
import { StudentCategoriesService } from '../../modules/student-categories/student-categories.service.js';
import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

/**
 * SYNTHETIC demo students (100) for trying student management, categories, filters and sign-in.
 * Fictional names, `example.com` emails and made-up mobiles only.
 *
 * - Everyone signs in with the shared demo password `Student@123`.
 * - Emails are `studentNNN@demo-students.example.com`, mobiles `+9191000000NN`..`+919100000100`.
 *   Delete them all later by that email domain.
 * - Ages (counted on the age cut-off date, or today when none is set): 20 each in the program's
 *   three age groups, 15 aged 4-7 and 15 aged 17-18 (flagged for category review), 10 spread over
 *   the groups. Categories are resolved with the same service registration uses.
 * - 80 ACTIVE, 12 PENDING_PAYMENT, 8 SUSPENDED. Every tenth student typed a school name instead
 *   of picking one from the list.
 *
 * Added to the organization the demo Portal Admin belongs to (the same one as seeds 010/030).
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

export const DEMO_STUDENTS_ORGANIZATION_ID = '0193a7c0-0000-7000-8000-000000000001';
export const DEMO_STUDENT_PASSWORD = 'Student@123';
const STUDENT_COUNT = 100;
const EMAIL_DOMAIN = 'demo-students.example.com';

const FIRST_NAMES = [
  'Aarav',
  'Ananya',
  'Vivaan',
  'Diya',
  'Aditya',
  'Ishita',
  'Kabir',
  'Meera',
  'Rohan',
  'Saanvi',
  'Arjun',
  'Kiara',
  'Reyansh',
  'Navya',
  'Vihaan',
  'Anika',
  'Krishna',
  'Myra',
  'Ayaan',
  'Tara',
];
const LAST_NAMES = [
  'Sharma',
  'Patil',
  'Iyer',
  'Khan',
  'Singh',
  'Das',
  'Reddy',
  'Joshi',
  'Nair',
  'Mehta',
];
const CITIES = ['Pune', 'Mumbai', 'Bengaluru', 'Delhi', 'Kolkata', 'Jaipur', 'Ahmedabad'];

/** Age of student `index` (0-based): the mix described above. */
function ageFor(index: number): number {
  if (index < 20) return 8 + (index % 3);
  if (index < 40) return 11 + (index % 3);
  if (index < 60) return 14 + (index % 3);
  if (index < 75) return 4 + (index % 4);
  if (index < 90) return 17 + (index % 2);
  return 8 + ((index * 7) % 9);
}

function statusFor(index: number): 'ACTIVE' | 'PENDING_PAYMENT' | 'SUSPENDED' {
  const slot = index % 25;
  if (slot < 3) return 'PENDING_PAYMENT';
  if (slot === 3 || slot === 4) return 'SUSPENDED';
  return 'ACTIVE';
}

/** ISO date of a birthday that makes the student exactly `age` on `asOf` (never a full year more). */
function dateOfBirthFor(asOf: string, age: number, daysPastBirthday: number): string {
  const base = new Date(`${asOf}T00:00:00Z`);
  base.setUTCFullYear(base.getUTCFullYear() - age);
  base.setUTCDate(base.getUTCDate() - daysPastBirthday);
  return base.toISOString().slice(0, 10);
}

export async function run(db: Kysely<Database>): Promise<void> {
  const organizationId = DEMO_STUDENTS_ORGANIZATION_ID;
  const today = todayInTimeZone(new Date(), REGISTRATION_TIME_ZONE);
  const asOf = (await readAgeCutoffDate(db, organizationId)) ?? today;

  const schools = await db
    .selectFrom('schools')
    .select(['id', 'grades'])
    .where('organization_id', '=', organizationId)
    .where('code', 'like', 'TEST-SCH-%')
    .where('is_active', '=', true)
    .orderBy('code')
    .execute();
  if (schools.length === 0) {
    throw new Error('Run the demo schools seed (030) first: no active TEST-SCH-* schools found.');
  }

  const passwordHash = await new ScryptPasswordHasher().hash(DEMO_STUDENT_PASSWORD);
  const categories = new StudentCategoriesService();

  await db.transaction().execute(async (trx) => {
    for (let index = 0; index < STUDENT_COUNT; index += 1) {
      const number = index + 1;
      const label = String(number).padStart(3, '0');
      const email = `student${label}@${EMAIL_DOMAIN}`;
      const mobile = `+91910000${String(number).padStart(4, '0')}`;

      const age = ageFor(index);
      const dateOfBirth = dateOfBirthFor(asOf, age, 20 + ((index * 37) % 300));
      const dob = checkDateOfBirth(dateOfBirth, today, asOf);
      if (!dob.ok || dob.age !== age || calculateAge(dateOfBirth, asOf) !== age) {
        throw new Error(`Date of birth ${dateOfBirth} does not give age ${String(age)} on ${asOf}`);
      }

      const grade = Math.min(12, Math.max(1, age - 5 + ((index % 3) - 1)));
      const usesListedSchool = number % 10 !== 0;
      const fitting = schools.filter((school) => (school.grades ?? []).includes(grade));
      const school =
        usesListedSchool && fitting.length > 0 ? fitting[index % fitting.length] : undefined;

      const firstName = FIRST_NAMES[index % FIRST_NAMES.length] ?? 'Student';
      const lastName = LAST_NAMES[Math.floor(index / 2) % LAST_NAMES.length] ?? 'Demo';
      const city = CITIES[index % CITIES.length] ?? 'Pune';
      const status = statusFor(index);
      const gender = GENDERS[index % GENDERS.length] ?? 'OTHER';
      const category = await categories.resolve(trx, organizationId, age, grade);

      const inserted = await trx
        .insertInto('users')
        .values({
          organization_id: organizationId,
          school_id: school?.id ?? null,
          email,
          mobile,
          password_hash: passwordHash,
          status,
          email_verified: true,
          mobile_verified: true,
        })
        // Re-running is safe: a student whose email already exists is left as it is.
        .onConflict((conflict) => conflict.column('email').doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!inserted) continue;

      await trx
        .insertInto('user_roles')
        .values({ user_id: inserted.id, role_code: 'STUDENT' })
        .execute();
      await trx
        .insertInto('student_profiles')
        .values({
          user_id: inserted.id,
          organization_id: organizationId,
          school_id: school?.id ?? null,
          school_name_other: school ? null : `Demo Private Tutorial ${city}`,
          full_name: `${firstName} ${lastName}`,
          date_of_birth: dateOfBirth,
          age_at_registration: age,
          grade,
          gender,
          parent_guardian_name: `${LAST_NAMES[(index + 3) % LAST_NAMES.length] ?? 'Demo'} Guardian ${label}`,
          address: `${String(number)} Demo Street, ${city}`,
          category_id: category.status === 'ASSIGNED' ? category.category.id : null,
          category_status: category.status,
          category_review_reason: category.status === 'PENDING_REVIEW' ? category.reason : null,
        })
        .execute();
    }
  });
}
