import { useState } from 'react';
import { CircleCheckBig } from 'lucide-react';

import { type CaptchaConfig } from '@/app/configuration/env';
import { Button } from '@/components/buttons/Button';
import { Modal } from '@/components/modals/Modal';
import { useSubmitEnquiry } from '@/hooks/use-public-site-queries';
import { type EnquiryReceipt } from '@/types/public-site';

import { EnquiryForm } from './EnquiryForm';

import styles from './Contact.module.css';

/** The enquiry form plus the confirmation popup shown once the backend has saved it. */
export function EnquiryPanel({ captcha }: { captcha: CaptchaConfig }) {
  const submitEnquiry = useSubmitEnquiry();
  // Set only from the backend's confirmation, so the popup never appears for an unsaved enquiry.
  const [receipt, setReceipt] = useState<EnquiryReceipt | null>(null);
  const closeReceipt = () => {
    setReceipt(null);
  };

  return (
    <>
      <EnquiryForm
        captcha={captcha}
        onSubmit={async (request) => {
          setReceipt(await submitEnquiry.mutateAsync(request));
        }}
      />
      <Modal
        open={receipt !== null}
        onClose={closeReceipt}
        size="sm"
        title="Enquiry sent"
        description="Thank you. We have received your enquiry and the program office will contact you."
        footer={<Button onClick={closeReceipt}>Done</Button>}
      >
        <div className={styles.receipt}>
          <span className={styles.receiptIcon} aria-hidden="true">
            <CircleCheckBig />
          </span>
          {receipt?.referenceNo ? (
            <p className={styles.reference}>
              <span className={styles.referenceLabel}>Your reference number</span>
              <strong className={styles.referenceNo}>{receipt.referenceNo}</strong>
              <span className={styles.referenceHint}>Keep it in case you need to follow up.</span>
            </p>
          ) : (
            <p className={styles.referenceHint}>Your enquiry has been saved.</p>
          )}
        </div>
      </Modal>
    </>
  );
}
