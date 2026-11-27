import { FeatureGrid } from '@/components/marketing/FeatureGrid';
import { Section } from '@/components/marketing/Section';

import { BENEFITS } from '../content/landing-content';

/** Benefits: practice tests, certificates, leaderboards and results. */
export function BenefitsSection() {
  return (
    <Section
      id="benefits"
      eyebrow="Why take part"
      title="More than an exam"
      description="Everything you need to prepare, measure your progress and celebrate how far you have come."
    >
      <FeatureGrid items={BENEFITS} columns={4} />
    </Section>
  );
}
