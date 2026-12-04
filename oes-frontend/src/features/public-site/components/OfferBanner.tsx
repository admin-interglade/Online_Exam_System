import { ArrowRight, PartyPopper } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Reveal } from '@/components/common/Reveal';

import { EARLY_BIRD_OFFER } from '../content/challenge-content';

import styles from './LandingSections.module.css';

/** Early-bird discount banner. Renders nothing until the offer is enabled. */
export function OfferBanner() {
  if (!EARLY_BIRD_OFFER.enabled) return null;
  const offer = EARLY_BIRD_OFFER;

  return (
    <section id="offer" aria-labelledby="offer-title" className={styles.section}>
      <Reveal className={styles.container}>
        <div className={styles.offer}>
          <span className={styles.offerIcon} aria-hidden="true">
            <PartyPopper />
          </span>
          <div className={styles.offerCopy}>
            <p className={styles.offerTag}>{offer.tag}</p>
            <h2 id="offer-title" className={styles.offerTitle}>
              {offer.title}{' '}
              <span className={styles.offerDiscount}>
                {offer.discount} <small>off</small>
              </span>
            </h2>
            <p className={styles.offerText}>{offer.description}</p>
          </div>
          <div className={styles.offerAction}>
            <CtaLink to={ROUTES.REGISTER} variant="amber" size="md" trailingIcon={<ArrowRight />}>
              {offer.cta}
            </CtaLink>
            <p className={styles.offerDeadline}>{offer.deadline}</p>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
