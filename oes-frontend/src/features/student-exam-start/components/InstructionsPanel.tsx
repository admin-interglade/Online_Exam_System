import { Card } from '@/components/common/Card';
import {
  type ExamInstructions,
  type RequirementLevel,
  type ResumePolicy,
  type TechnicalRequirements,
} from '@/types/exam-eligibility';

import styles from '../ExamStart.module.css';

const REQUIREMENT_TEXT: Readonly<Record<RequirementLevel, string>> = {
  REQUIRED: 'Required',
  OPTIONAL: 'Optional',
  NOT_REQUIRED: 'Not required',
};

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** What happens if the connection or the browser is lost. The server enforces every limit. */
function ResumeRules({ policy }: { policy: ResumePolicy }) {
  if (!policy.enabled) {
    return <li>If you leave the exam page you cannot come back to it.</li>;
  }
  return (
    <>
      <li>
        You can come back to your exam up to {String(policy.maxResumes)}{' '}
        {plural(policy.maxResumes, 'time', 'times')} if your connection or browser fails. The timer
        keeps running while you are away.
      </li>
      {!policy.allowNewTabResume && <li>Do not open the exam in a second window.</li>}
      {!policy.allowBrowserRestart && (
        <li>If your browser closes, you cannot continue the exam.</li>
      )}
    </>
  );
}

function Facts({ data }: { data: ExamInstructions }) {
  const marking = data.markingScheme;
  const rows: { label: string; value: string }[] = [];
  if (data.durationMinutes !== null) {
    rows.push({ label: 'Duration', value: `${String(data.durationMinutes)} minutes` });
  }
  if (data.sections > 0) rows.push({ label: 'Sections', value: String(data.sections) });
  if (data.totalQuestions !== null) {
    rows.push({ label: 'Questions', value: String(data.totalQuestions) });
  }
  if (marking.totalMarks !== null) {
    rows.push({ label: 'Total marks', value: String(marking.totalMarks) });
  }
  if (marking.marksPerQuestion !== null) {
    rows.push({ label: 'Marks per question', value: String(marking.marksPerQuestion) });
  }
  rows.push({
    label: 'Negative marking',
    value:
      marking.negativeMarking && marking.negativeMarksPerWrongAnswer !== null
        ? `Yes: ${String(marking.negativeMarksPerWrongAnswer)} ${plural(marking.negativeMarksPerWrongAnswer, 'mark', 'marks')} deducted for each wrong answer`
        : marking.negativeMarking
          ? 'Yes'
          : 'No',
  });
  // Shown only when the template sets a passing percentage.
  if (data.passingPercentage !== null) {
    rows.push({ label: 'Passing percentage', value: `${String(data.passingPercentage)}%` });
  }
  rows.push({ label: 'Navigation', value: data.navigation.summary });
  return (
    <dl className={styles.facts}>
      {rows.map((row) => (
        <div key={row.label} className={styles.fact}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Requirements({ requirements }: { requirements: TechnicalRequirements }) {
  const internet = requirements.internet;
  return (
    <ul className={styles.plainList} aria-label="Technical requirements">
      {requirements.supportedBrowsers.length > 0 && (
        <li>
          Browser:{' '}
          {requirements.supportedBrowsers
            .map((browser) => `${browser.name} ${String(browser.minVersion)}+`)
            .join(', ')}
        </li>
      )}
      <li>
        Screen: at least {String(requirements.minimumScreen.width)}×
        {String(requirements.minimumScreen.height)}
      </li>
      <li>Camera: {REQUIREMENT_TEXT[requirements.webcam]}</li>
      <li>Microphone: {REQUIREMENT_TEXT[requirements.microphone]}</li>
      <li>Fullscreen: {REQUIREMENT_TEXT[requirements.fullscreen]}</li>
      <li>
        Internet: a round trip under {String(internet.maxLatencyMs)} ms (under{' '}
        {String(internet.warnLatencyMs)} ms is recommended)
        {internet.minDownloadMbps !== null
          ? `, at least ${String(internet.minDownloadMbps)} Mbps`
          : ''}
      </li>
    </ul>
  );
}

/**
 * The exam instructions exactly as the server returned them. A part the response did not carry
 * (no sections, no passing percentage, no rules...) is simply not shown.
 */
export function InstructionsPanel({ data }: { data: ExamInstructions }) {
  return (
    <Card as="section" title="Exam instructions" description={data.examName}>
      <div className={styles.instructions}>
        <Facts data={data} />

        {data.sectionList.length > 0 && (
          <section aria-labelledby="sections-heading" className={styles.block}>
            <h3 id="sections-heading" className={styles.blockTitle}>
              Sections
            </h3>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className="srOnly">Sections of this exam</caption>
                <thead>
                  <tr>
                    <th scope="col">No.</th>
                    <th scope="col">Section</th>
                    <th scope="col">Questions</th>
                    <th scope="col">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sectionList.map((section) => (
                    <tr key={section.position}>
                      <td>{String(section.position)}</td>
                      <th scope="row">{section.name}</th>
                      <td>{String(section.questionCount)}</td>
                      <td>
                        {section.durationMinutes === null
                          ? '—'
                          : `${String(section.durationMinutes)} min`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data.submissionRules.length > 0 && (
          <section aria-labelledby="submission-heading" className={styles.block}>
            <h3 id="submission-heading" className={styles.blockTitle}>
              Submission
            </h3>
            <ul className={styles.plainList}>
              {data.submissionRules.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
          </section>
        )}

        {data.instructions.length > 0 && (
          <section aria-labelledby="rules-heading" className={styles.block}>
            <h3 id="rules-heading" className={styles.blockTitle}>
              Instructions
            </h3>
            <ul className={styles.plainList}>
              {data.instructions.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
          </section>
        )}

        {(data.proctoring.enabled || data.proctoring.summary !== '') && (
          <section aria-labelledby="proctoring-heading" className={styles.block}>
            <h3 id="proctoring-heading" className={styles.blockTitle}>
              Proctoring: {data.proctoring.enabled ? 'on' : 'off'}
            </h3>
            {data.proctoring.summary !== '' && <p>{data.proctoring.summary}</p>}
            {data.proctoring.maxViolations !== null && (
              <p>
                Leaving the exam screen too many times (more than{' '}
                {String(data.proctoring.maxViolations)}) can end your exam automatically.
              </p>
            )}
          </section>
        )}

        {(data.fullscreenRequired || data.resumePolicy !== null) && (
          <section aria-labelledby="rules-of-attempt-heading" className={styles.block}>
            <h3 id="rules-of-attempt-heading" className={styles.blockTitle}>
              During the exam
            </h3>
            <ul className={styles.plainList}>
              {data.fullscreenRequired && <li>The exam runs in full screen. Do not leave it.</li>}
              {data.resumePolicy !== null && <ResumeRules policy={data.resumePolicy} />}
            </ul>
          </section>
        )}

        <section aria-labelledby="requirements-heading" className={styles.block}>
          <h3 id="requirements-heading" className={styles.blockTitle}>
            Technical requirements
          </h3>
          <Requirements requirements={data.technicalRequirements} />
        </section>
      </div>
    </Card>
  );
}
