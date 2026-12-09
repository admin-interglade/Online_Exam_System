import { Link } from 'react-router';
import { Lock } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Card } from '@/components/common/Card';
import { type StudentProfile } from '@/types/student-profile';
import { formatDisplayDate } from '@/utils/date';

import styles from '../StudentProfile.module.css';

const NOT_PROVIDED = 'Not provided';

/**
 * Registration details locked after sign-up (name, date of birth, grade, school), shown as plain
 * text with no edit controls: they decide the student's category, so only an administrator can
 * change them. The backend rejects any attempt to change them through R9 regardless.
 */
export function PersonalInfoSection({ personal }: { personal: StudentProfile['personal'] }) {
  const rows = [
    { label: 'Full name', value: personal.name },
    {
      label: 'Date of birth',
      value: personal.dateOfBirth ? formatDisplayDate(personal.dateOfBirth) : NOT_PROVIDED,
    },
    { label: 'Grade', value: personal.grade?.label ?? NOT_PROVIDED },
    {
      label: 'School',
      value: personal.school
        ? `${personal.school.name}${personal.school.listed ? '' : ' (not on the school list)'}`
        : NOT_PROVIDED,
    },
  ];

  return (
    <Card
      as="section"
      aria-label="Personal information"
      title="Personal information"
      description="These details were set at registration and can only be changed by an administrator."
    >
      <dl className={styles.readOnlyList}>
        {rows.map((row) => (
          <div key={row.label} className={styles.readOnlyRow}>
            <dt>
              {row.label}
              <Lock aria-hidden="true" className={styles.lockIcon} />
              <span className="srOnly"> (locked)</span>
            </dt>
            <dd>{row.value}</dd>
          </div>
        ))}
        {personal.gender && (
          <div className={styles.readOnlyRow}>
            <dt>Gender</dt>
            <dd>{personal.gender}</dd>
          </div>
        )}
      </dl>
      <Alert status="info" title="Need to correct these details?">
        Name, date of birth, grade and school decide your exam category, so you can't change them
        here. Use “Request a correction” below for your date of birth, grade or school. For your
        name, ask your School Admin or <Link to={ROUTES.CONTACT}>contact the Portal Admin</Link>.
      </Alert>
    </Card>
  );
}
