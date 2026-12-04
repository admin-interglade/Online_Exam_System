import {
  normalizeMobile,
  type RegistrationFormValues,
} from '@/features/registration/registration-form-model';
import { type SchoolStudentDetail, type UpdateSchoolStudentRequest } from '@/types/school-students';

import { type GuardianContacts } from './register-model';

/** The fields that differ from the student's current details, trimmed as they are sent. */
export function changesOf(
  student: SchoolStudentDetail,
  values: RegistrationFormValues,
  contacts: GuardianContacts,
): Omit<UpdateSchoolStudentRequest, 'reason'> {
  const changes: Omit<UpdateSchoolStudentRequest, 'reason'> = {};
  const name = values.name.trim();
  if (name !== student.name) changes.name = name;
  if (values.dateOfBirth && values.dateOfBirth !== student.dateOfBirth) {
    changes.dateOfBirth = values.dateOfBirth;
  }
  if (values.grade !== null && Number(values.grade) !== student.grade) {
    changes.grade = Number(values.grade);
  }
  if (values.gender && values.gender !== student.gender) {
    changes.gender = values.gender as SchoolStudentDetail['gender'];
  }
  const parent = values.parentGuardianName.trim();
  if (parent !== student.parentGuardianName) changes.parentGuardianName = parent;
  const address = values.address.trim();
  if (address !== student.address) changes.address = address;
  if (student.contactEditable) {
    const email = values.email.trim();
    if (email.toLowerCase() !== student.email.toLowerCase()) changes.email = email;
    const mobile = normalizeMobile(values.mobile);
    if (mobile !== student.mobile) changes.mobile = mobile;
  }
  const guardianEmail = contacts.guardianEmail.trim() || null;
  if (guardianEmail !== student.guardianEmail) changes.guardianEmail = guardianEmail;
  const guardianMobile = normalizeMobile(contacts.guardianMobile) || null;
  if (guardianMobile !== student.guardianMobile) changes.guardianMobile = guardianMobile;
  return changes;
}
