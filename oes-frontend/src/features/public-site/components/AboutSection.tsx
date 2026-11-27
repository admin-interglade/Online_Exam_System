import { FeatureGrid } from '@/components/marketing/FeatureGrid';
import { Section } from '@/components/marketing/Section';

import { ABOUT_PILLARS } from '../content/landing-content';

export interface AboutSectionProps {
  headingLevel?: 1 | 2;
}

/** About the Program: what the exam is, who runs it, and its purpose. */
export function AboutSection({ headingLevel }: AboutSectionProps) {
  return (
    <Section
      id="about"
      eyebrow="About the program"
      title="One program, three chances to shine"
      description="A fair, structured way for school students to test themselves, grow with practice and be recognised for what they achieve."
      headingLevel={headingLevel}
    >
      <FeatureGrid items={ABOUT_PILLARS} />
    </Section>
  );
}
