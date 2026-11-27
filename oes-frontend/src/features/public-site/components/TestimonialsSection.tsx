import { Quote } from 'lucide-react';

import { Reveal } from '@/components/common/Reveal';
import { Section } from '@/components/marketing/Section';

import {
  PARTNER_SCHOOLS,
  type PartnerSchool,
  SOCIAL_PROOF_IS_SAMPLE,
  TESTIMONIALS,
} from '../content/landing-content';

import styles from './TestimonialsSection.module.css';

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');

/** Testimonials / Partners: student and parent quotes, then partner school logos. */
export function TestimonialsSection() {
  return (
    <Section
      id="testimonials"
      eyebrow="Students, parents and schools"
      title="Loved by learners and the people who support them"
    >
      {SOCIAL_PROOF_IS_SAMPLE && (
        <p className={styles.sampleNote}>
          Sample content: approved quotes and partner logos will replace these.
        </p>
      )}
      <ul className={styles.quotes}>
        {TESTIMONIALS.map((testimonial, index) => (
          <li key={testimonial.id} className={styles.quoteItem}>
            <Reveal order={index} className={styles.reveal}>
              <figure className={styles.quote}>
                <Quote className={styles.quoteMark} aria-hidden="true" />
                <blockquote className={styles.quoteText}>
                  <p>{testimonial.quote}</p>
                </blockquote>
                <figcaption className={styles.attribution}>{testimonial.attribution}</figcaption>
              </figure>
            </Reveal>
          </li>
        ))}
      </ul>
      <div className={styles.partners}>
        <h3 className={styles.partnersTitle}>Our partner schools</h3>
        <ul className={styles.logos}>
          {PARTNER_SCHOOLS.map((school, index) => (
            <li key={school.id}>
              <Reveal order={index}>
                <PartnerLogo school={school} />
              </Reveal>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

function PartnerLogo({ school }: { school: PartnerSchool }) {
  return (
    <span className={styles.logo}>
      {school.logoSrc ? (
        <img src={school.logoSrc} alt={school.name} className={styles.logoImage} />
      ) : (
        <>
          <span className={styles.logoMark} aria-hidden="true">
            {initialsOf(school.name)}
          </span>
          <span className={styles.logoName}>{school.name}</span>
        </>
      )}
    </span>
  );
}
