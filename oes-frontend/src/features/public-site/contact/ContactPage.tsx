import {
  ClipboardCheck,
  Mail,
  MailQuestion,
  MessageSquareText,
  MessagesSquare,
  PhoneCall,
  ShieldCheck,
  UserRoundX,
} from 'lucide-react';

import { env } from '@/app/configuration/env';
import { Reveal } from '@/components/common/Reveal';
import { EmptyState } from '@/components/feedback/EmptyState';

import { EnquiryPanel } from './EnquiryPanel';

import styles from './Contact.module.css';

const NEXT_STEPS = [
  {
    icon: ClipboardCheck,
    title: 'You get a reference number',
    text: 'We save your enquiry and show the reference straight away.',
  },
  {
    icon: MessagesSquare,
    title: 'The program office reviews it',
    text: 'A member of the team reads your message.',
  },
  {
    icon: PhoneCall,
    title: 'We get back to you',
    text: 'By the email address or phone number you give us.',
  },
] as const;

function ContactEmailLink({ address }: { address: string }) {
  return (
    <a className={styles.emailLink} href={`mailto:${address}`}>
      {address}
    </a>
  );
}

/** /contact: the public contact and enquiry form (OES-32). No sign-in needed. */
export function ContactPage() {
  const { captcha, contactEmail } = env;

  return (
    <section aria-labelledby="contact-title" className={styles.page}>
      <div className={styles.backdrop} aria-hidden="true">
        <span className={styles.glowPrimary} />
        <span className={styles.glowAccent} />
        <span className={styles.grid} />
      </div>
      <div className={styles.inner}>
        <header className={styles.intro}>
          <p className={styles.eyebrow}>
            <MessageSquareText aria-hidden="true" />
            Contact us
          </p>
          <h1 id="contact-title" className={styles.headline}>
            Send us an enquiry
          </h1>
          <p className={styles.lead}>
            Questions about the program, registration or results? Tell us how to reach you and the
            program office will get back to you.
          </p>
          <ul className={styles.assurances}>
            <li>
              <UserRoundX aria-hidden="true" />
              No account needed
            </li>
            <li>
              <ShieldCheck aria-hidden="true" />
              Protected by a security check
            </li>
          </ul>
        </header>

        <Reveal className={styles.cardWrap}>
          <div className={styles.card}>
            {captcha ? (
              <>
                <div className={styles.cardHeader}>
                  <span className={styles.cardIcon} aria-hidden="true">
                    <Mail />
                  </span>
                  <div>
                    <h2 className={styles.cardTitle}>Your enquiry</h2>
                    <p className={styles.cardText}>It takes about a minute to fill in.</p>
                  </div>
                </div>
                <EnquiryPanel captcha={captcha} />
              </>
            ) : (
              <EmptyState
                icon={MailQuestion}
                title="The enquiry form is not available right now"
                description={
                  contactEmail ? (
                    <>
                      Please email the program office at <ContactEmailLink address={contactEmail} />
                      .
                    </>
                  ) : (
                    'Please check back soon.'
                  )
                }
              />
            )}
          </div>
        </Reveal>

        <aside className={styles.aside} aria-labelledby="contact-next-title">
          <h2 id="contact-next-title" className={styles.asideTitle}>
            What happens next
          </h2>
          <ol className={styles.steps}>
            {NEXT_STEPS.map(({ icon: Icon, title, text }) => (
              <li key={title} className={styles.step}>
                <span className={styles.stepIcon} aria-hidden="true">
                  <Icon />
                </span>
                <div>
                  <p className={styles.stepTitle}>{title}</p>
                  <p className={styles.stepText}>{text}</p>
                </div>
              </li>
            ))}
          </ol>
          {contactEmail && (
            <div className={styles.emailCard}>
              <span className={styles.emailIcon} aria-hidden="true">
                <Mail />
              </span>
              <p>
                <span className={styles.emailLabel}>Prefer email?</span>
                <ContactEmailLink address={contactEmail} />
              </p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
