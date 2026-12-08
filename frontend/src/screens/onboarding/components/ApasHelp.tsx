import { useState } from "react";
import { ExternalLink, FileQuestion } from "lucide-react";
import { Button, Modal } from "@/ui";

const ONE_STOP = "https://onestop.umn.edu/academics/undergraduate/apas";

/** Steps follow One Stop's "Run an APAS report for declared program(s)" guide (ONE_STOP). */
export function ApasHelp() {
  const [open, setOpen] = useState(false);
  return (
    <div className="apas-help surf">
      <FileQuestion className="ic apas-help-icon" aria-hidden />
      <div className="apas-help-text">
        <b>Don't have your APAS report yet?</b>
        <span className="muted">It's a free PDF from MyU and takes about two minutes. We'll walk you through it.</span>
      </div>
      <Modal
        open={open}
        onOpenChange={setOpen}
        size="md"
        title="How to get your APAS report"
        subtitle="APAS is the U's degree audit. You'll save it as a PDF, then upload it here."
        trigger={<Button size="sm">Show me how</Button>}
        footer={<Button onClick={() => setOpen(false)}>Got it, back to upload</Button>}
      >
        <ol className="apas-help-steps">
          <li>
            <b>Open MyU.</b> Sign in at{" "}
            <a href="https://umn.uachieve.com/" target="_blank" rel="noopener noreferrer">
              myu.umn.edu <ExternalLink className="ic sm" aria-hidden />
            </a>{" "}
            and select the <b>Academics</b> tab at the top.
          </li>
          <li>
            <b>Find APAS.</b> Scroll to the bottom of the Academics page and click the <b>APAS</b> link.
          </li>
          <li>
            <b>Choose PDF first.</b> Before running anything, open <b>Advanced Settings</b> and select <b>PDF</b>.
            <span className="muted"> If you skip this, the report only shows on screen and you can't upload it.</span>
          </li>
          <li>
            <b>Run it.</b> Click <b>Run Declared Programs</b>. It can take a few seconds.
          </li>
          <li>
            <b>Pick the newest report.</b> On the completed requests page, check the date created and click{" "}
            <b>View APAS</b> on the most recent one.
          </li>
          <li>
            <b>Save and upload.</b> Download or save the PDF to your computer or phone, then come back and drop it in the upload box.
          </li>
        </ol>
        <div className="apas-help-stuck">
          <b>Stuck?</b>
          <ul>
            <li>
              <b>No declared major yet?</b> On the APAS page, use <b>Run a What-if APAS</b>, pick your college, program and catalog year, then follow steps 4 to 6.
            </li>
            <li>
              <b>Can't get it at all?</b> Close this and choose <b>Enter courses manually</b> or <b>Skip for now</b>. You can update your courses later in Settings.
            </li>
            <li>
              Questions about your report? Ask your advisor or see{" "}
              <a href={ONE_STOP} target="_blank" rel="noopener noreferrer">
                One Stop's APAS guide <ExternalLink className="ic sm" aria-hidden />
              </a>
              .
            </li>
          </ul>
        </div>
      </Modal>
    </div>
  );
}
