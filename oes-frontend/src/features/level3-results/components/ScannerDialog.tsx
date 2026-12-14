import { useCallback, useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useScanAttendance } from '@/hooks/use-level3-results';
import { type ScanResult } from '@/types/level3-results';

import {
  cameraScanSupported,
  describeResultsFailure,
  extractQrToken,
  formatInstant,
  type ResultsFailure,
} from '../level3-results-model';
import { Feedback } from './Feedback';

import styles from '../Level3Results.module.css';

/** The subset of the browser's QR detector this screen uses. */
interface Detector {
  detect: (source: HTMLVideoElement) => Promise<readonly { rawValue: string }[]>;
}
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

const SCAN_INTERVAL_MS = 400;
/** The same code is not sent again for this long, so holding a card steady scans it once. */
const REPEAT_GUARD_MS = 4000;

/**
 * Check students in by scanning the QR code on their admit card. The camera is used where the
 * browser can read QR codes; otherwise (or as a fallback) the code can be pasted. The server
 * checks the code, the exam and the slot: a duplicate scan changes nothing.
 */
export function ScannerDialog({
  examId,
  slotId,
  onClose,
}: {
  examId: string;
  slotId: string;
  onClose: () => void;
}) {
  const scan = useScanAttendance(examId);
  const [manualToken, setManualToken] = useState('');
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraProblem, setCameraProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
  const [last, setLast] = useState<ScanResult | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const recent = useRef<{ token: string; at: number } | null>(null);
  const busy = useRef(false);
  const supported = cameraScanSupported();

  const submit = useCallback(
    (scanned: string) => {
      const qrToken = extractQrToken(scanned);
      if (qrToken === '' || busy.current) return;
      const now = Date.now();
      if (recent.current?.token === qrToken && now - recent.current.at < REPEAT_GUARD_MS) return;
      recent.current = { token: qrToken, at: now };
      busy.current = true;
      setFailure(null);
      scan.mutate(
        { slotId, qrToken },
        {
          onSuccess: (result) => {
            setLast(result);
          },
          onError: (error) => {
            setLast(null);
            setFailure(describeResultsFailure(error, 'scan'));
          },
          onSettled: () => {
            busy.current = false;
          },
        },
      );
    },
    [scan, slotId],
  );

  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  }, [submit]);

  useEffect(() => {
    if (!cameraOn) return undefined;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let stopped = false;
    const start = async () => {
      try {
        const Detector = (globalThis as unknown as { BarcodeDetector: DetectorConstructor })
          .BarcodeDetector;
        const detector = new Detector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (stopped) {
          stream.getTracks().forEach((track) => {
            track.stop();
          });
          return;
        }
        const element = video.current;
        if (!element) return;
        element.srcObject = stream;
        await element.play().catch(() => undefined);
        timer = window.setInterval(() => {
          void detector
            .detect(element)
            .then((codes) => {
              const code = codes[0];
              if (code) submitRef.current(code.rawValue);
            })
            .catch(() => undefined);
        }, SCAN_INTERVAL_MS);
      } catch {
        setCameraProblem('The camera could not be opened. Allow camera access, or paste the code.');
        setCameraOn(false);
      }
    };
    void start();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearInterval(timer);
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
    };
  }, [cameraOn]);

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title="Scan admit cards"
      description="Hold the QR code on the student's admit card in front of the camera."
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className={styles.column}>
        <Feedback failure={failure} notice={null} />
        {cameraProblem && (
          <Alert status="warning" title="Camera unavailable">
            {cameraProblem}
          </Alert>
        )}
        {supported ? (
          <>
            {cameraOn && <video ref={video} className={styles.video} muted playsInline />}
            <Button
              variant="secondary"
              leadingIcon={<ScanLine aria-hidden="true" />}
              onClick={() => {
                setCameraProblem(null);
                setCameraOn((on) => !on);
              }}
            >
              {cameraOn ? 'Stop camera' : 'Start camera'}
            </Button>
          </>
        ) : (
          <p className={styles.muted}>
            This browser cannot read QR codes with the camera. Paste the code below instead.
          </p>
        )}
        <form
          className={styles.toolbar}
          onSubmit={(event) => {
            event.preventDefault();
            submit(manualToken);
            setManualToken('');
          }}
        >
          <TextInput
            label="Admit card code"
            helperText="The code or link from the QR code."
            value={manualToken}
            maxLength={2000}
            onChange={(event) => {
              setManualToken(event.target.value);
            }}
          />
          <Button type="submit" loading={scan.isPending} disabled={manualToken.trim() === ''}>
            Check in
          </Button>
        </form>
        {last && (
          <Alert status="success" title="Checked in">
            <dl className={styles.detail}>
              <dt>Student</dt>
              <dd>{last.studentName}</dd>
              <dt>Roll number</dt>
              <dd>{last.rollNumber}</dd>
              <dt>School</dt>
              <dd>{last.schoolName ?? '—'}</dd>
              <dt>Check-in</dt>
              <dd>{formatInstant(last.checkInTime)}</dd>
              <dt>Status</dt>
              <dd>
                <Badge tone="success" dot>
                  Present
                </Badge>
              </dd>
            </dl>
          </Alert>
        )}
      </div>
    </Modal>
  );
}
